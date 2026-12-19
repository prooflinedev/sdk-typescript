import type { components } from "./schema.js";

const VERSION = "12.28.0";
const DEFAULT_BASE_URL = "https://proofline.sh";
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_RETRIES = 3;
const MAX_CONFIGURED_RETRIES = 10;
const MAX_RETRY_SECONDS = 60;
const MAX_TIMER_MS = 2_147_483_647;
const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const inspect = Symbol.for("nodejs.util.inspect.custom");
const secrets = new WeakMap<SecretToken, string>();

/** Why a review request created nothing; `reason` names the setting to change. */
export type RunNowRefusal = components["schemas"]["RunNowRefusalView"];

interface ConfigurationViolation {
  key: string;
  reason: string;
  line?: number | null;
}

/** Recovery details for a refused API v2 configuration request. */
export type ConfigurationProblem =
  | {
      type: "urn:proofline:api:v2:key_owned_by_file";
      key: string;
      owner: { path: string; commit_sha: string; line: number };
    }
  | {
      type: "urn:proofline:api:v2:key_locked";
      key: string;
      owner: { layer: string; resource_id: string };
    }
  | {
      type: "urn:proofline:api:v2:invalid_configuration";
      errors: ConfigurationViolation[];
      notices?: ConfigurationViolation[];
    }
  | {
      type: "urn:proofline:api:v2:approval_required";
      approval_id: string;
      approval_url: string;
      approval_categories: string[];
    };

export interface ProblemFields {
  title?: string;
  refusal?: RunNowRefusal;
  repositoryName?: string;
  configurationProblem?: ConfigurationProblem;
  code?: string;
  retryAfterMs?: number;
}

export class SecretToken {
  readonly #value: string;

  constructor(value: string) {
    if (
      !value ||
      /\s/.test(value) ||
      Array.from(value).some(
        (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
      )
    ) {
      throw new TypeError(
        "a nonempty Proofline token without whitespace is required",
      );
    }
    this.#value = value;
    secrets.set(this, value);
  }

  apply(headers: Headers): void {
    headers.set("Authorization", `Bearer ${this.#value}`);
  }

  toString(): string {
    return "SecretToken([redacted])";
  }

  toJSON(): string {
    return "[redacted]";
  }

  [inspect](): string {
    return this.toString();
  }
}

export class ProoflineError extends Error {
  readonly #problemType: string;
  readonly #detail: string;
  readonly #fields: ProblemFields;

  constructor(
    readonly status: number,
    type: string,
    detail: string,
    fields: ProblemFields = {},
    options?: ErrorOptions,
  ) {
    super(`Proofline request failed with status ${status}`, options);
    this.name = "ProoflineError";
    this.#problemType = type;
    this.#detail = detail;
    this.#fields = fields;
  }

  get type(): string {
    return this.#problemType;
  }

  get detail(): string {
    return this.#detail;
  }

  /** The server's problem class, such as `invalid request`. */
  get title(): string | undefined {
    return this.#fields.title;
  }

  /** The typed refusal of a review request that created nothing. */
  get refusal(): RunNowRefusal | undefined {
    return this.#fields.refusal;
  }

  /** The refused repository's name within its owner. */
  get repositoryName(): string | undefined {
    return this.#fields.repositoryName;
  }

  get configurationProblem(): ConfigurationProblem | undefined {
    return this.#fields.configurationProblem;
  }

  /** The problem's stable code, such as `private_beta_required`, when the server sends one. */
  get code(): string | undefined {
    return this.#fields.code;
  }

  /** Parsed `Retry-After` delay in milliseconds when the server sent a valid header. */
  get retryAfterMs(): number | undefined {
    return this.#fields.retryAfterMs;
  }

  toJSON(): { status: number } {
    return { status: this.status };
  }

  [inspect](): string {
    return this.toString();
  }
}

export interface ClientOptions {
  /** Defaults to `PROOFLINE_BASE_URL`, then to `https://proofline.sh`. */
  baseUrl?: string;
  token?: string | SecretToken;
  requestTimeoutMs?: number;
  /** Maximum automatic retries for retryable GET failures. Defaults to 3 (0 to 10). */
  maxRetries?: number;
}

export interface Parameters {
  path?: object;
  query?: object;
  revisionHeaders?: RevisionHeaders | undefined;
}

export interface RevisionResponse<T> {
  body: T;
  etag: string | null;
}

type RevisionHeaders = Partial<
  Record<"If-Match" | "If-None-Match" | "Idempotency-Key", string | undefined>
>;

export type Invoke = <T>(
  method: string,
  template: string,
  parameters: Parameters,
  body?: object,
  revision?: { etag?: true; headers?: RevisionHeaders },
) => Promise<T>;

function environmentToken(): string {
  const token =
    typeof process === "undefined" ? undefined : process.env.PROOFLINE_TOKEN;
  if (!token) {
    throw new TypeError("Pass a Proofline token or set PROOFLINE_TOKEN.");
  }
  return token;
}

function environmentBaseUrl(): string | undefined {
  if (typeof process === "undefined") return undefined;
  // An empty variable, as a CI template leaves behind, counts as unset.
  return process.env.PROOFLINE_BASE_URL || undefined;
}

function origin(value: string, name: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError(
      `${name} must be an absolute HTTPS URL or loopback HTTP URL`,
    );
  }
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "[::1]" ||
    /^127\.\d+\.\d+\.\d+$/.test(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/"
  ) {
    throw new TypeError(
      `${name} must be an HTTPS origin or loopback HTTP origin without credentials`,
    );
  }
  return url;
}

function configuredOrigin(baseUrl: string | undefined): URL {
  if (baseUrl !== undefined) return origin(baseUrl, "baseUrl");
  const fromEnvironment = environmentBaseUrl();
  return fromEnvironment === undefined
    ? origin(DEFAULT_BASE_URL, "baseUrl")
    : origin(fromEnvironment, "PROOFLINE_BASE_URL");
}

function positive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new TypeError(`${name} must be a finite positive number`);
  }
  return value;
}

function retryCount(value: number): number {
  if (
    !Number.isSafeInteger(value) ||
    value < 0 ||
    value > MAX_CONFIGURED_RETRIES
  ) {
    throw new TypeError(
      `maxRetries must be an integer from 0 to ${MAX_CONFIGURED_RETRIES}`,
    );
  }
  return value;
}

export function abortedError(signal: AbortSignal): ProoflineError {
  return new ProoflineError(
    0,
    "urn:proofline:sdk:aborted",
    "the request was aborted",
    {},
    { cause: signal.reason },
  );
}

async function decoded(
  response: Response,
  deadline: number,
  signal: AbortSignal,
  callerSignal: AbortSignal | undefined,
  waitTimeout: boolean,
  decode: (text: string, headers: Headers) => unknown,
): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) {
    if (!response.ok) return undefined;
    throw new ProoflineError(
      response.status,
      "urn:proofline:sdk:invalid-response",
      "the response has no JSON body",
    );
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ProoflineError(
          response.status,
          "urn:proofline:sdk:invalid-response",
          "the response exceeds 8 MiB",
        );
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof ProoflineError) throw error;
    if (callerSignal?.aborted) throw abortedError(callerSignal);
    if (response.ok && (signal.aborted || performance.now() >= deadline))
      throw new ProoflineError(
        0,
        waitTimeout
          ? "urn:proofline:sdk:timeout"
          : "urn:proofline:sdk:transport",
        waitTimeout
          ? "the review wait deadline expired"
          : "the successful response body did not finish within its timeout",
      );
    throw new ProoflineError(
      response.status,
      "urn:proofline:sdk:invalid-response",
      "the response body could not be read",
    );
  } finally {
    reader.releaseLock();
  }
  const data = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    data.set(chunk, offset);
    offset += chunk.length;
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  if (response.ok) {
    // Once all bytes are read, decode failures are invalid responses even at deadline.
    try {
      return decode(decoder.decode(data), response.headers);
    } catch (error) {
      if (error instanceof ProoflineError) throw error;
      throw new ProoflineError(
        response.status,
        "urn:proofline:sdk:invalid-response",
        "the response body could not be decoded",
      );
    }
  }
  try {
    return JSON.parse(decoder.decode(data)) as unknown;
  } catch {
    // A complete HTTP refusal need not carry a UTF-8 JSON Problem to be retryable.
    return undefined;
  }
}

type Body = Record<string, unknown>;

function record(value: unknown): value is Body {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function redacted(value: unknown, secret: string): unknown {
  if (typeof value === "string")
    return secret ? value.replaceAll(secret, "[redacted]") : value;
  if (Array.isArray(value)) return value.map((item) => redacted(item, secret));
  if (record(value))
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, redacted(item, secret)]),
    );
  return value;
}

function environment(value: unknown): boolean {
  return (
    record(value) &&
    ["id", "external_key", "display_name", "status"].every(
      (key) => typeof value[key] === "string",
    )
  );
}

type Shape = (view: Body) => boolean;
const always: Shape = () => true;
const linked: Shape = (view) => environment(view.environment);
const explained: Shape = (view) => typeof view.detail === "string";
// Keyed by every documented reason, so a contract change fails the type check.
const refusalShapes = {
  TRIGGER_DISABLED: always,
  REPOSITORY_DISABLED: always,
  NO_LINKED_ENVIRONMENT: always,
  ENVIRONMENT_REVIEWS_OFF: linked,
  ENVIRONMENT_NOT_READY: (view) =>
    linked(view) &&
    (view.status_detail === undefined ||
      view.status_detail === null ||
      typeof view.status_detail === "string"),
  ENVIRONMENT_EVIDENCE_UNAVAILABLE: linked,
  INVALID_DELIVERY_CONFIGURATION: (view) =>
    explained(view) &&
    (view.environment === undefined ||
      view.environment === null ||
      environment(view.environment)),
  PULL_REQUEST_UNKNOWN: always,
  AUTHOR_HAS_NO_SEAT: always,
  PULL_REQUEST_CLOSED: always,
} satisfies Record<RunNowRefusal["reason"], Shape>;

function refusal(value: unknown): RunNowRefusal | undefined {
  if (!record(value) || typeof value.reason !== "string") return undefined;
  const shape = Object.hasOwn(refusalShapes, value.reason)
    ? refusalShapes[value.reason as RunNowRefusal["reason"]]
    : undefined;
  return shape?.(value) ? (value as RunNowRefusal) : undefined;
}

function configurationViolation(value: unknown): ConfigurationViolation | null {
  if (!record(value)) return null;
  const { key, reason, line } = value;
  if (typeof key !== "string" || typeof reason !== "string") return null;
  if (
    line === null ||
    (typeof line === "number" && Number.isSafeInteger(line) && line >= 0)
  )
    return { key, reason, line };
  return { key, reason };
}

// Undefined means an unrelated problem. Null means a recognized type with malformed fields.
function configurationProblem(
  type: string,
  body: Body,
): ConfigurationProblem | null | undefined {
  const { key, owner, errors, approval_id, approval_url, approval_categories } =
    body;
  switch (type) {
    case "urn:proofline:api:v2:key_owned_by_file": {
      if (typeof key !== "string" || !record(owner)) return null;
      const { path, commit_sha, line } = owner;
      if (
        typeof path !== "string" ||
        typeof commit_sha !== "string" ||
        typeof line !== "number" ||
        !Number.isInteger(line)
      )
        return null;
      return { type, key, owner: { path, commit_sha, line } };
    }
    case "urn:proofline:api:v2:key_locked": {
      if (typeof key !== "string" || !record(owner)) return null;
      const { layer, resource_id } = owner;
      if (typeof layer !== "string" || typeof resource_id !== "string")
        return null;
      return { type, key, owner: { layer, resource_id } };
    }
    case "urn:proofline:api:v2:invalid_configuration": {
      if (!Array.isArray(errors)) return null;
      const violations = errors.map(configurationViolation);
      if (!violations.every((violation) => violation !== null)) return null;
      const notices = Array.isArray(body.notices)
        ? body.notices
            .map(configurationViolation)
            .filter((notice) => notice !== null)
        : undefined;
      return {
        type,
        errors: violations,
        ...(notices === undefined ? {} : { notices }),
      };
    }
    case "urn:proofline:api:v2:approval_required":
      if (
        typeof approval_id !== "string" ||
        typeof approval_url !== "string" ||
        !Array.isArray(approval_categories) ||
        !approval_categories.every((category) => typeof category === "string")
      )
        return null;
      return { type, approval_id, approval_url, approval_categories };
    default:
      return undefined;
  }
}

function problem(
  status: number,
  value: unknown,
  token: SecretToken,
  retryAfterMs?: number,
): ProoflineError {
  const baseFields: ProblemFields =
    retryAfterMs === undefined ? {} : { retryAfterMs };
  if (!record(value))
    return new ProoflineError(
      status,
      "about:blank",
      "the server refused the request without a problem detail",
      baseFields,
    );
  const body = redacted(value, secrets.get(token) ?? "") as Body;
  const type = typeof body.type === "string" ? body.type : "about:blank";
  const title = typeof body.title === "string" ? body.title : undefined;
  const detail =
    typeof body.detail === "string"
      ? body.detail
      : title === undefined
        ? "the server refused the request without a problem detail"
        : // Logged internal errors omit detail; the problem itself still arrived.
          `the server returned the problem "${title}" without a detail`;
  const fields: ProblemFields = {
    ...baseFields,
    ...(title === undefined ? {} : { title }),
    ...(typeof body.code === "string" ? { code: body.code } : {}),
  };
  const configuration = configurationProblem(type, body);
  if (configuration === null)
    return new ProoflineError(
      status,
      "urn:proofline:sdk:invalid-response",
      detail,
      fields,
    );
  if (configuration !== undefined)
    return new ProoflineError(status, type, detail, {
      ...fields,
      configurationProblem: configuration,
    });
  // The contract types a refusal only as a review request's 400. The 402 a
  // credit refusal answers is undocumented, so it stays a plain problem.
  if (status !== 400 || !("refusal" in body))
    return new ProoflineError(status, type, detail, fields);
  const view = refusal(body.refusal);
  if (
    view === undefined ||
    typeof body.repository_name !== "string" ||
    typeof body.detail !== "string" ||
    title === undefined
  )
    return new ProoflineError(
      status,
      "urn:proofline:sdk:invalid-response",
      detail,
      fields,
    );
  return new ProoflineError(status, type, detail, {
    ...fields,
    title,
    refusal: view,
    repositoryName: body.repository_name,
  });
}

function parseRetryAfterMs(header: string | null): number | undefined {
  if (header === null) return undefined;
  const trimmed = header.trim();
  const seconds = /^\d+$/.test(trimmed)
    ? Number(trimmed)
    : Math.max(0, (httpDate(trimmed) - Date.now()) / 1000);
  return Number.isFinite(seconds) ? seconds * 1000 : undefined;
}

function retryDelay(
  header: string | null,
  retryAfterMs: number | undefined,
  attempt: number,
): number | undefined {
  if (header === null) {
    const ceiling = Math.min(2 ** attempt, MAX_RETRY_SECONDS) * 1000;
    // Equal jitter spreads concurrent retries across [50%, 100%] of the cap without zero-delay loops.
    return Math.round(ceiling * (0.5 + 0.5 * Math.random()));
  }
  return retryAfterMs !== undefined && retryAfterMs <= MAX_RETRY_SECONDS * 1000
    ? retryAfterMs
    : undefined;
}

function httpDate(value: string): number {
  let canonical = value;
  if (
    !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
      value,
    )
  ) {
    const obsolete =
      /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d{2})-(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)-(\d{2}) (\d{2}:\d{2}:\d{2}) GMT$/.exec(
        value,
      );
    const asctime =
      /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{2}| \d) (\d{2}:\d{2}:\d{2}) (\d{4})$/.exec(
        value,
      );
    if (obsolete) {
      const futureLimit = new Date();
      const currentYear = futureLimit.getUTCFullYear();
      const year = Math.floor(currentYear / 100) * 100 + Number(obsolete[4]);
      canonical = `${obsolete[1]?.slice(0, 3)}, ${obsolete[2]} ${obsolete[3]} ${year} ${obsolete[5]} GMT`;
      futureLimit.setUTCFullYear(currentYear + 50);
      if (Date.parse(canonical) > futureLimit.getTime())
        canonical = `${obsolete[1]?.slice(0, 3)}, ${obsolete[2]} ${obsolete[3]} ${year - 100} ${obsolete[5]} GMT`;
    } else if (asctime) {
      canonical = `${asctime[1]}, ${asctime[3]?.trim().padStart(2, "0")} ${asctime[2]} ${asctime[5]} ${asctime[4]} GMT`;
    } else {
      return Number.NaN;
    }
  }
  const timestamp = Date.parse(canonical);
  return new Date(timestamp).toUTCString() === canonical
    ? timestamp
    : Number.NaN;
}

export function sleep(
  milliseconds: number,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortedError(signal));
  if (!signal) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortedError(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class Transport {
  readonly #base: URL;
  readonly #token: SecretToken;
  readonly #timeout: number;
  readonly #maxRetries: number;

  constructor(options: ClientOptions) {
    this.#base = configuredOrigin(options.baseUrl);
    const token = options.token ?? environmentToken();
    this.#token = token instanceof SecretToken ? token : new SecretToken(token);
    this.#timeout = positive(
      options.requestTimeoutMs ?? 30_000,
      "requestTimeoutMs",
    );
    this.#maxRetries = retryCount(options.maxRetries ?? MAX_RETRIES);
  }

  reviewUrl(orgId: string, reviewId: string): string {
    return new URL(
      `/orgs/by-id/${coordinate(orgId)}/reviews/${coordinate(reviewId)}`,
      this.#base,
    ).href;
  }

  async request<T>(
    method: string,
    template: string,
    parameters: Parameters,
    deadline?: number,
    body?: object,
    decode: (text: string, headers: Headers) => unknown = (text) =>
      JSON.parse(text),
    accept = "application/json, application/problem+json",
    mcpPhase?: "initialize" | "notification" | "call",
    callerSignal?: AbortSignal,
  ): Promise<T> {
    const path = Object.entries(parameters.path ?? {}).reduce(
      (value, [key, coordinateValue]) =>
        value.replace(`{${key}}`, coordinate(coordinateValue)),
      template,
    );
    if (/[{}]/.test(path))
      throw new TypeError("a required path coordinate is missing");
    const url = new URL(path, this.#base);
    // Every public query parameter is form style with explode: an array
    // repeats its name and an object sends one pair per member.
    for (const [key, value] of Object.entries(parameters.query ?? {})) {
      if (value === null || value === undefined) continue;
      const pairs: [string, unknown][] = Array.isArray(value)
        ? value.map((item) => [key, item])
        : typeof value === "object"
          ? Object.entries(value)
          : [[key, value]];
      for (const [name, item] of pairs)
        if (item !== null && item !== undefined)
          url.searchParams.append(name, String(item));
    }
    const requestBody = body === undefined ? undefined : JSON.stringify(body);
    if (mcpPhase && new TextEncoder().encode(requestBody).length > 8192)
      throw new TypeError("MCP request exceeds 8192 bytes");
    for (let attempt = 0; ; attempt += 1) {
      if (callerSignal?.aborted) throw abortedError(callerSignal);
      const headers = new Headers({
        Accept: accept,
        "User-Agent": `proofline-typescript/${VERSION}`,
      });
      for (const [name, value] of Object.entries(
        parameters.revisionHeaders ?? {},
      )) {
        if (value !== undefined) {
          try {
            headers.set(name, value);
          } catch {
            throw new TypeError("invalid revision header value");
          }
        }
      }
      if (requestBody !== undefined)
        headers.set("Content-Type", "application/json");
      if (mcpPhase) {
        headers.set("Origin", this.#base.origin);
        if (mcpPhase !== "initialize")
          headers.set("MCP-Protocol-Version", "2025-11-25");
      }
      this.#token.apply(headers);
      const now = performance.now();
      const waitRemaining =
        deadline === undefined ? this.#timeout : deadline - now;
      const remaining = Math.min(this.#timeout, waitRemaining);
      const waitTimeout =
        deadline !== undefined && waitRemaining <= this.#timeout;
      if (remaining <= 0)
        throw new ProoflineError(
          0,
          "urn:proofline:sdk:timeout",
          "the request deadline expired",
        );
      const requestDeadline = now + remaining;
      const timeoutController = new AbortController();
      const timeoutTimer = setTimeout(
        () => timeoutController.abort(),
        Math.min(Math.ceil(remaining), MAX_TIMER_MS),
      );
      const signal = callerSignal
        ? AbortSignal.any([callerSignal, timeoutController.signal])
        : timeoutController.signal;
      let response: Response;
      let value: unknown;
      try {
        try {
          response = await fetch(url, {
            method,
            headers,
            ...(requestBody === undefined ? {} : { body: requestBody }),
            redirect: "manual",
            credentials: "omit",
            signal,
          });
        } catch (error) {
          if (callerSignal?.aborted) throw abortedError(callerSignal);
          if (signal.aborted && waitTimeout)
            throw new ProoflineError(
              0,
              "urn:proofline:sdk:timeout",
              "the review wait deadline expired",
            );
          throw new ProoflineError(
            0,
            "urn:proofline:sdk:transport",
            signal.aborted
              ? "the request did not receive a response within its timeout"
              : "Could not reach the Proofline API.",
            {},
            { cause: error },
          );
        }
        if (mcpPhase && response.ok) {
          const notification = mcpPhase === "notification";
          if (
            response.status !== (notification ? 202 : 200) ||
            response.headers.has("mcp-session-id") ||
            (!notification &&
              response.headers.get("content-type")?.split(";")[0]?.trim() !==
                "application/json")
          ) {
            await response.body?.cancel();
            throw new ProoflineError(
              0,
              "urn:proofline:sdk:mcp",
              "Unsupported MCP response",
            );
          }
          if (notification && !response.body) return undefined as T;
        }
        value = await decoded(
          response,
          requestDeadline,
          signal,
          callerSignal,
          waitTimeout,
          decode,
        );
      } finally {
        clearTimeout(timeoutTimer);
      }
      if (response.ok) return value as T;
      const retryAfterHeader = response.headers.get("Retry-After");
      const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
      const error = problem(response.status, value, this.#token, retryAfterMs);
      const delay = retryDelay(retryAfterHeader, retryAfterMs, attempt);
      if (
        method !== "GET" ||
        !RETRYABLE_STATUSES.has(response.status) ||
        attempt >= this.#maxRetries ||
        delay === undefined
      )
        throw error;
      if (callerSignal?.aborted) throw abortedError(callerSignal);
      if (deadline !== undefined && performance.now() + delay >= deadline) {
        throw new ProoflineError(
          0,
          "urn:proofline:sdk:timeout",
          "the review timeout expires before the server permits a retry",
        );
      }
      await sleep(delay, callerSignal);
    }
  }
}

function coordinate(value: unknown): string {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    value === "" ||
    value === "." ||
    value === ".."
  ) {
    throw new TypeError(
      "path coordinates must be nonempty strings or numbers without traversal segments",
    );
  }
  return encodeURIComponent(String(value));
}

import type { components } from "./schema.js";

const VERSION = "12.52.0";
export const SDK_VERSION = VERSION;
const DEFAULT_BASE_URL = "https://proofline.sh";
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_RETRIES = 3;
const MAX_RETRY_SECONDS = 60;
const RETRYABLE_STATUSES = [429, 503];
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
}

export class SecretToken {
  readonly #value: string;

  constructor(value: string) {
    if (typeof value !== "string" || !/^[\x21-\x7e]+$/.test(value)) {
      throw new TypeError(
        "a nonempty Proofline token of printable ASCII without whitespace is required",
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
  /**
   * Called once for every HTTP attempt, including each retry, so a caller can
   * record request metrics or trace spans. The hook cannot change, delay or
   * fail a request: the client ignores what it returns and what it throws.
   */
  onRequest?: (event: RequestEvent) => void;
}

/** One HTTP attempt as the client saw it. It never carries the token. */
export interface RequestEvent {
  /** The HTTP method, such as `GET`. */
  readonly method: string;
  /**
   * The route template, such as `/api/v1/organizations/{org_id}/findings/{finding_id}`.
   * It carries no IDs, query values or other request data, so it keeps metric
   * label cardinality bounded.
   */
  readonly route: string;
  /** The HTTP status, or `0` when no response arrived. */
  readonly status: number;
  /** `0` for the first attempt of a call, then one more for each retry. */
  readonly attempt: number;
  /** Milliseconds from sending the request to decoding the response or failing. */
  readonly durationMs: number;
  /**
   * `success` when the call returns, `retry` when the client sends the same
   * request again, and `error` when the call throws.
   */
  readonly outcome: "success" | "retry" | "error";
  /** For `retry`, the milliseconds the client waits before the next attempt. */
  readonly retryInMs?: number;
  /** For `error`, the `type` of the `ProoflineError` the call throws. */
  readonly errorType?: string;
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

export function requireUuid(value: unknown, field: string): void {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
  )
    throw new TypeError(`${field} must be a UUID string`);
}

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

function hasAsciiControlOrSpace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return false;
}

function origin(value: string, name: string): URL {
  if (typeof value !== "string" || hasAsciiControlOrSpace(value)) {
    throw new TypeError(
      `${name} must be an absolute HTTPS URL or loopback HTTP URL without whitespace or control characters`,
    );
  }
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
    /[?#@]/.test(value) ||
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

async function decoded(
  response: Response,
  deadline: number,
  signal: AbortSignal,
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
  let complete = false;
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
    complete = true;
    const data = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.length;
    }
    const decoder = new TextDecoder("utf-8", { fatal: true });
    if (response.ok) return decode(decoder.decode(data), response.headers);
    try {
      return JSON.parse(decoder.decode(data)) as unknown;
    } catch {
      // A complete HTTP refusal need not carry a UTF-8 JSON Problem to be retryable.
      return undefined;
    }
  } catch (error) {
    if (error instanceof ProoflineError) throw error;
    // A retryable refusal cut off at the wait deadline reports the wait timing
    // out, as the Python SDK's check_stream does. Other refusals keep their
    // status.
    const timeoutOnExpiry =
      response.ok ||
      (waitTimeout && RETRYABLE_STATUSES.includes(response.status));
    if (timeoutOnExpiry && (signal.aborted || performance.now() >= deadline))
      throw new ProoflineError(
        0,
        waitTimeout
          ? "urn:proofline:sdk:timeout"
          : "urn:proofline:sdk:transport",
        waitTimeout
          ? "the review wait deadline expired"
          : "the successful response body did not finish within its timeout",
      );
    if (response.ok && !complete)
      throw new ProoflineError(
        0,
        "urn:proofline:sdk:transport",
        "the connection closed before the complete response arrived",
        {},
        { cause: error },
      );
    throw new ProoflineError(
      response.status,
      "urn:proofline:sdk:invalid-response",
      "the response is not valid UTF-8 JSON",
    );
  } finally {
    reader.releaseLock();
  }
}

type Body = Record<string, unknown>;

function record(value: unknown): value is Body {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function redacted(value: unknown, secret: string): unknown {
  if (typeof value === "string")
    return secret ? value.replaceAll(secret, "[redacted]") : value;
  if (!Array.isArray(value) && !record(value)) return value;

  // The byte limit bounds a response's size, not its nesting depth. Walk the
  // parsed JSON explicitly so an extension cannot overflow the JavaScript stack
  // before its HTTP problem reaches the caller or the retry policy.
  type Container = Body | unknown[];
  const result: Container = Array.isArray(value) ? [] : {};
  const pending: [Container, Container][] = [[value, result]];
  while (pending.length > 0) {
    const frame = pending.pop();
    if (!frame) break;
    const [source, target] = frame;
    for (const [key, item] of Object.entries(source)) {
      let replacement: unknown;
      if (Array.isArray(item) || record(item)) {
        const child: Container = Array.isArray(item) ? [] : {};
        pending.push([item, child]);
        replacement = child;
      } else {
        replacement =
          typeof item === "string" && secret
            ? item.replaceAll(secret, "[redacted]")
            : item;
      }
      // Like Object.fromEntries, retain __proto__ as an own data property.
      Object.defineProperty(target, key, {
        value: replacement,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
  }
  return result;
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
): ProoflineError {
  if (!record(value))
    return new ProoflineError(
      status,
      "about:blank",
      "the server refused the request without a problem detail",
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

function retryDelay(
  header: string | null,
  attempt: number,
  maximum: number,
): number | undefined {
  if (header === null) return Math.min(2 ** attempt, MAX_RETRY_SECONDS) * 1000;
  const seconds = /^\d+$/.test(header.trim())
    ? Number(header)
    : Math.max(0, (httpDate(header.trim()) - Date.now()) / 1000);
  return Number.isFinite(seconds) && seconds <= maximum
    ? seconds * 1000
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

export function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class Transport {
  readonly #base: URL;
  readonly #token: SecretToken;
  readonly #timeout: number;
  readonly #onRequest: ((event: RequestEvent) => void) | undefined;

  constructor(options: ClientOptions) {
    this.#base = configuredOrigin(options.baseUrl);
    const token = options.token ?? environmentToken();
    this.#token = token instanceof SecretToken ? token : new SecretToken(token);
    this.#timeout = positive(
      options.requestTimeoutMs ?? 30_000,
      "requestTimeoutMs",
    );
    if (
      options.onRequest !== undefined &&
      typeof options.onRequest !== "function"
    )
      throw new TypeError("onRequest must be a function");
    this.#onRequest = options.onRequest;
  }

  #report(event: RequestEvent): void {
    const hook = this.#onRequest;
    if (hook === undefined) return;
    try {
      const result: unknown = hook(Object.freeze(event));
      // An async hook's rejection must not surface as an unhandled rejection.
      if (
        typeof result === "object" &&
        result !== null &&
        typeof (result as { then?: unknown }).then === "function"
      )
        Promise.resolve(result).catch(() => {});
    } catch {
      // Telemetry never changes the outcome of a request.
    }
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
      const signal = AbortSignal.timeout(Math.ceil(remaining));
      const report = (
        status: number,
        outcome: RequestEvent["outcome"],
        detail: { retryInMs?: number; errorType?: string } = {},
      ): void =>
        this.#report({
          method,
          route: template,
          status,
          attempt,
          durationMs: performance.now() - now,
          outcome,
          ...detail,
        });
      let response: Response;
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
        const failure =
          signal.aborted && waitTimeout
            ? new ProoflineError(
                0,
                "urn:proofline:sdk:timeout",
                "the review wait deadline expired",
              )
            : new ProoflineError(
                0,
                "urn:proofline:sdk:transport",
                signal.aborted
                  ? "the request did not receive a response within its timeout"
                  : "Could not reach the Proofline API.",
                {},
                { cause: error },
              );
        report(0, "error", { errorType: failure.type });
        throw failure;
      }
      if (mcpPhase && response.ok) {
        const notification = mcpPhase === "notification";
        if (
          response.status !== (notification ? 202 : 200) ||
          response.headers.has("mcp-session-id") ||
          (!notification &&
            response.headers
              .get("content-type")
              ?.split(";")[0]
              ?.trim()
              .toLowerCase() !== "application/json")
        ) {
          await response.body?.cancel();
          report(response.status, "error", {
            errorType: "urn:proofline:sdk:mcp",
          });
          throw new ProoflineError(
            0,
            "urn:proofline:sdk:mcp",
            "Unsupported MCP response",
          );
        }
        if (notification && !response.body) {
          report(response.status, "success");
          return undefined as T;
        }
      }
      let value: unknown;
      try {
        value = await decoded(
          response,
          requestDeadline,
          signal,
          waitTimeout,
          decode,
        );
      } catch (error) {
        report(
          response.status,
          "error",
          error instanceof ProoflineError ? { errorType: error.type } : {},
        );
        throw error;
      }
      if (response.ok) {
        report(response.status, "success");
        return value as T;
      }
      const error = problem(response.status, value, this.#token);
      // A read without a caller deadline waits at most a minute for a retry. A
      // review wait spends its own deadline, so it honors a longer hint that fits
      // inside that deadline instead of ending the wait with the refusal.
      const delay = retryDelay(
        response.headers.get("Retry-After"),
        attempt,
        deadline === undefined ? MAX_RETRY_SECONDS : Number.POSITIVE_INFINITY,
      );
      if (
        method !== "GET" ||
        !RETRYABLE_STATUSES.includes(response.status) ||
        attempt >= MAX_RETRIES ||
        delay === undefined
      ) {
        report(response.status, "error", { errorType: error.type });
        throw error;
      }
      if (deadline !== undefined && performance.now() + delay >= deadline) {
        report(response.status, "error", {
          errorType: "urn:proofline:sdk:timeout",
        });
        throw new ProoflineError(
          0,
          "urn:proofline:sdk:timeout",
          "the review timeout expires before the server permits a retry",
        );
      }
      report(response.status, "retry", { retryInMs: delay });
      await sleep(delay);
    }
  }
}

function coordinate(value: unknown): string {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    (typeof value === "number" && !Number.isFinite(value)) ||
    value === "" ||
    value === "." ||
    value === ".."
  ) {
    throw new TypeError(
      "path coordinates must be nonempty strings or finite numbers without traversal segments",
    );
  }
  return encodeURIComponent(String(value));
}

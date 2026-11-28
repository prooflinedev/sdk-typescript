import { ProoflineError, type Transport } from "./transport.js";

/** Strings in tool results remain untrusted; structuredContent is server-owned JSON. */
export interface KnowledgeResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
/** Selects one authorized organization for this call only. */
export interface McpTarget {
  organization_id?: string;
}
export interface RepositoryKnowledge extends McpTarget {
  repository: string;
  commit?: string;
}
const PROTOCOL = "2025-11-25";
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function refused(detail = "Invalid or refused MCP response"): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:mcp", detail);
}
function envelope(value: unknown, id: number): Record<string, unknown> {
  if (
    !object(value) ||
    value.jsonrpc !== "2.0" ||
    value.id !== id ||
    "error" in value ||
    !object(value.result)
  )
    throw refused();
  return value.result;
}
function toolResult(value: unknown): value is KnowledgeResult {
  return (
    object(value) &&
    Array.isArray(value.content) &&
    value.content.every(
      (item: unknown) =>
        object(item) && item.type === "text" && typeof item.text === "string",
    ) &&
    (value.isError === undefined || typeof value.isError === "boolean") &&
    (value.structuredContent === undefined || object(value.structuredContent))
  );
}

/** Typed knowledge operations over Proofline's stateless MCP endpoint. Calls never retry. */
export class McpTools {
  constructor(private readonly transport: Transport) {}

  protected async call(name: string, args: object): Promise<KnowledgeResult> {
    // Bind the per-call target before protocol negotiation yields to the caller.
    const callArguments = { ...args };
    const invoke = (
      body: object,
      phase: "initialize" | "notification" | "call",
    ) =>
      this.transport.request<unknown>(
        "POST",
        "/mcp",
        {},
        undefined,
        body,
        (text) => {
          if (phase === "notification") {
            if (text !== "") throw refused();
            return undefined;
          }
          return JSON.parse(text) as unknown;
        },
        "application/json, text/event-stream",
        phase,
      );
    const initialized = envelope(
      await invoke(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: PROTOCOL,
            capabilities: {},
            clientInfo: { name: "proofline-typescript", version: "1" },
          },
        },
        "initialize",
      ),
      1,
    );
    if (initialized.protocolVersion !== PROTOCOL) throw refused();
    await invoke(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      "notification",
    );
    const result = envelope(
      await invoke(
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name, arguments: callArguments },
        },
        "call",
      ),
      2,
    );
    if (!toolResult(result)) throw refused();
    return result;
  }
}

/** Discover the organizations currently authorized for this MCP credential. */
export class McpClient extends McpTools {
  listOrganizations(): Promise<KnowledgeResult> {
    return this.call("list_organizations", {});
  }
}

/** A refusal code from https://proofline.sh/docs/mcp-tools/#refusal-codes, or a newer one as its string. */
export type McpRefusalCode =
  | "INVALID_INPUT"
  | "NOT_AUTHENTICATED"
  | "NOT_AUTHORIZED"
  | "ORGANIZATION_REQUIRED"
  | "RESOURCE_NOT_FOUND"
  | "CAPABILITY_NOT_AVAILABLE"
  | "BACKEND_UNAVAILABLE"
  | (string & {});

/** Why a tool call was refused, and what to change or do next. */
export interface McpRefusal {
  code: McpRefusalCode;
  /** A sentence for the agent or person that says what to change or do next. */
  message: string;
  /** True only when sending the same call again can succeed. */
  retryable: boolean;
  /** The console page that links a repository audit's report, from `review_url`. */
  reviewUrl?: string;
  /**
   * The scopes a missing-scope challenge asks an MCP OAuth connection to request through
   * consent, including those it already holds.
   */
  scopes?: string[];
  /** The address of the server's protected resource metadata, from the same challenge. */
  resourceMetadata?: string;
}

/** A tool's reply. A success's `data` is the answer as sent, untrusted-text wrappers included. */
export type McpReply =
  | { ok: true; data: unknown }
  | { ok: false; error: McpRefusal };

// RFC 9110 section 11.6.1: a challenge is a scheme, then a token68 or comma-separated
// parameters whose values are tokens or quoted strings.
const SEPARATORS = /[ \t,]*/y;
const SCHEME = /[!#$%&'*+.^_`|~\w-]+/y;
const TOKEN68 = /[ \t]+[\w\-.~+/]+=*(?=[ \t]*(?:,|$))/y;
const PARAMETER =
  /([!#$%&'*+.^_`|~\w-]+)[ \t]*=[ \t]*(?:([!#$%&'*+.^_`|~\w-]+)|"((?:[^"\\]|\\.)*)")/y;

interface Challenge {
  scheme: string;
  parameters: Map<string, string>;
}

/** Every challenge in a WWW-Authenticate value, or none when any part does not parse. */
function challenges(value: string): Challenge[] {
  const found: Challenge[] = [];
  let at = 0;
  const read = (pattern: RegExp) => {
    pattern.lastIndex = at;
    const match = pattern.exec(value);
    if (match) at = pattern.lastIndex;
    return match;
  };
  for (;;) {
    read(SEPARATORS);
    if (at === value.length) return found;
    const current = found.at(-1);
    const parameter = read(PARAMETER);
    if (parameter) {
      const [, name = "", token, quoted = ""] = parameter;
      const key = name.toLowerCase();
      if (!current || current.parameters.has(key)) return [];
      current.parameters.set(key, token ?? quoted.replace(/\\(.)/g, "$1"));
      continue;
    }
    const scheme = read(SCHEME);
    if (!scheme) return [];
    found.push({ scheme: scheme[0].toLowerCase(), parameters: new Map() });
    read(TOKEN68);
  }
}

// https://proofline.sh/docs/mcp-tools/#missing-scopes: `_meta["mcp/www_authenticate"]` holds
// a Bearer challenge whose error is insufficient_scope. Anything else adds nothing.
function scopeChallenge(
  meta: unknown,
): Pick<McpRefusal, "scopes" | "resourceMetadata"> {
  const values = object(meta) ? meta["mcp/www_authenticate"] : undefined;
  if (!Array.isArray(values)) return {};
  for (const value of values) {
    if (typeof value !== "string") continue;
    for (const { scheme, parameters } of challenges(value)) {
      if (
        scheme !== "bearer" ||
        parameters.get("error") !== "insufficient_scope"
      )
        continue;
      const scope = parameters.get("scope");
      const resourceMetadata = parameters.get("resource_metadata");
      return {
        ...(scope === undefined
          ? {}
          : { scopes: scope.split(/\s+/).filter(Boolean) }),
        ...(resourceMetadata === undefined ? {} : { resourceMetadata }),
      };
    }
  }
  return {};
}

// A client that reads only text gets the same reply as one JSON text block.
function textReply(
  content: KnowledgeResult["content"],
): Record<string, unknown> {
  const [block] = content;
  if (content.length === 1 && block) {
    try {
      const reply: unknown = JSON.parse(block.text);
      if (object(reply)) return reply;
    } catch {
      // Text that is not JSON carries no reply.
    }
  }
  throw refused("the MCP tool result carries no reply envelope");
}

/**
 * Decodes the reply in a result from a `client.mcp`, `client.knowledge` or `client.fixes`
 * helper. It reads `structuredContent`, or the JSON text block of a result without it. A missing
 * or malformed reply, or one whose `ok` disagrees with `isError`, throws `urn:proofline:sdk:mcp`.
 */
export function mcpReply(result: KnowledgeResult): McpReply {
  if (!toolResult(result))
    throw new TypeError("mcpReply requires the result of an MCP helper");
  const reply = result.structuredContent ?? textReply(result.content);
  // A success carries data, and a refusal carries an error in its place.
  if (
    typeof reply.ok !== "boolean" ||
    Object.hasOwn(reply, "data") !== reply.ok ||
    Object.hasOwn(reply, "error") === reply.ok
  )
    throw refused("the MCP tool reply envelope is malformed");
  if (reply.ok === (result.isError === true))
    throw refused("the MCP tool reply disagrees with isError");
  if (reply.ok) return { ok: true, data: reply.data };
  const { error } = reply;
  if (
    !object(error) ||
    typeof error.code !== "string" ||
    typeof error.message !== "string" ||
    typeof error.retryable !== "boolean" ||
    (error.review_url !== undefined &&
      error.review_url !== null &&
      typeof error.review_url !== "string")
  )
    throw refused("the MCP tool reply envelope is malformed");
  return {
    ok: false,
    error: {
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      ...(typeof error.review_url === "string"
        ? { reviewUrl: error.review_url }
        : {}),
      ...scopeChallenge("_meta" in result ? result._meta : undefined),
    },
  };
}

import { ProoflineError, requireUuid, type Transport } from "./transport.js";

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
export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
export function refused(): ProoflineError {
  return new ProoflineError(
    0,
    "urn:proofline:sdk:mcp",
    "Invalid or refused MCP response",
  );
}
/** A tool error the server returned as a result, such as a denied read. */
export function toolRefused(
  body: Record<string, unknown> | undefined,
): ProoflineError {
  const error = object(body?.error) ? body.error : {};
  return new ProoflineError(
    0,
    "urn:proofline:sdk:mcp",
    typeof error.message === "string"
      ? error.message
      : "The tool refused the call",
    typeof error.code === "string" ? { code: error.code } : {},
  );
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

// Compare UUIDs by value across the four formats accepted by the MCP server.
export function uuidKey(field: string, value: string): string {
  if (typeof value === "string") {
    if (/^[0-9a-f]{32}$/i.test(value)) return value.toLowerCase();
    const id =
      value.startsWith("{") && value.endsWith("}")
        ? value.slice(1, -1)
        : value.replace(/^urn:uuid:/i, "");
    if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id))
      return id.replaceAll("-", "").toLowerCase();
  }
  throw new TypeError(`${field} must be a UUID string`);
}

/** Typed knowledge operations over Proofline's stateless MCP endpoint. Calls never retry. */
export class McpTools {
  constructor(private readonly transport: Transport) {}

  protected async call(name: string, args: object): Promise<KnowledgeResult> {
    // Bind the per-call target before protocol negotiation yields to the caller.
    const callArguments: Record<string, unknown> = { ...args };
    const organizationId = callArguments.organization_id;
    if (organizationId !== undefined)
      requireUuid(organizationId, "organization_id");

    const call = {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name, arguments: callArguments },
    };
    if (new TextEncoder().encode(JSON.stringify(call)).length > 8192)
      throw new TypeError("MCP request exceeds 8192 bytes");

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
    const result = envelope(await invoke(call, "call"), 2);
    if (
      !Array.isArray(result.content) ||
      result.content.some(
        (item: unknown) =>
          !object(item) ||
          item.type !== "text" ||
          typeof item.text !== "string",
      ) ||
      (result.isError !== undefined && typeof result.isError !== "boolean") ||
      (result.structuredContent !== undefined &&
        !object(result.structuredContent))
    )
      throw refused();
    return result as unknown as KnowledgeResult;
  }
}

/** Discover the organizations currently authorized for this MCP credential. */
export class McpClient extends McpTools {
  listOrganizations(): Promise<KnowledgeResult> {
    return this.call("list_organizations", {});
  }
}

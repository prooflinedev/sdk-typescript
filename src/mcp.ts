import { ProoflineError, type Transport } from "./transport.js";

/** Strings in tool results remain untrusted; structuredContent is server-owned JSON. */
export interface KnowledgeResult {
  content: { type: "text"; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}
/** Server-advertised metadata. Treat tool descriptions and schemas as untrusted. */
export interface McpToolDefinition {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Record<string, unknown> & { type: "object" };
  outputSchema?: Record<string, unknown> & { type: "object" };
  annotations?: Record<string, unknown>;
}
export interface McpToolsPage {
  tools: McpToolDefinition[];
  nextCursor?: string | null;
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
function refused(): ProoflineError {
  return new ProoflineError(
    0,
    "urn:proofline:sdk:mcp",
    "Invalid or refused MCP response",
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

function objectSchema(value: unknown): boolean {
  return object(value) && value.type === "object";
}
function toolDefinition(value: unknown): boolean {
  return (
    object(value) &&
    typeof value.name === "string" &&
    value.name.length > 0 &&
    (value.title === undefined || typeof value.title === "string") &&
    (value.description === undefined ||
      typeof value.description === "string") &&
    objectSchema(value.inputSchema) &&
    (value.outputSchema === undefined || objectSchema(value.outputSchema)) &&
    (value.annotations === undefined || object(value.annotations))
  );
}

/** Operations over Proofline's stateless MCP endpoint. Requests never retry. */
export class McpTools {
  constructor(private readonly transport: Transport) {}

  protected async call(name: string, args: object): Promise<KnowledgeResult> {
    // Bind the per-call target before protocol negotiation yields to the caller.
    const result = await this.request("tools/call", {
      name,
      arguments: { ...args },
    });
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

  protected async request(
    method: "tools/call" | "tools/list",
    params?: object,
  ): Promise<Record<string, unknown>> {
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
    if (
      initialized.protocolVersion !== PROTOCOL ||
      (method === "tools/list" &&
        (!object(initialized.capabilities) ||
          !object(initialized.capabilities.tools)))
    )
      throw refused();
    await invoke(
      { jsonrpc: "2.0", method: "notifications/initialized" },
      "notification",
    );
    return envelope(
      await invoke({ jsonrpc: "2.0", id: 2, method, params }, "call"),
      2,
    );
  }
}

/** Discover tools and authorized organizations over MCP. */
export class McpClient extends McpTools {
  async listTools(cursor?: string): Promise<McpToolsPage> {
    if (cursor !== undefined && typeof cursor !== "string")
      throw new TypeError("MCP tools cursor must be a string");
    const result = await this.request(
      "tools/list",
      cursor === undefined ? undefined : { cursor },
    );
    if (
      !Array.isArray(result.tools) ||
      !result.tools.every(toolDefinition) ||
      (result.nextCursor != null && typeof result.nextCursor !== "string")
    )
      throw refused();
    return result as unknown as McpToolsPage;
  }

  listOrganizations(): Promise<KnowledgeResult> {
    return this.call("list_organizations", {});
  }
}

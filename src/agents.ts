import type { components } from "./schema.js";
import { ProoflineError } from "./transport.js";

export type AgentVendor = components["schemas"]["AgentVendor"];
export type AgentSession = components["schemas"]["AgentSession"];
export type AgentSessionTarget = components["schemas"]["AgentSessionTarget"];
export type AgentSessionConnection =
  components["schemas"]["AgentSessionConnection"];

/** What the person approves: the exact text, the pinned target and the connection that would run it. */
export interface AgentSessionPreview {
  readonly untrustedText: string;
  readonly promptDigest: string;
  readonly withheldValues: number;
  readonly target: Readonly<AgentSessionTarget>;
  /** Names the billing account the session would run on, when the server labels one. */
  readonly connection: Readonly<AgentSessionConnection>;
}

export interface AgentSessionApproval {
  /**
   * Shows the preview to a person. Only `true` starts the session; any other
   * value, or a thrown error, starts nothing.
   */
  approve: (preview: AgentSessionPreview) => boolean | Promise<boolean>;
  /** Start with this connection. It must be one the prompt lists. */
  connectionId?: string;
  /** Start with this organization's only listed connection for the vendor. */
  vendor?: AgentVendor;
}

export type AgentSessionStart =
  | { status: "STARTED"; session: AgentSession; preview: AgentSessionPreview }
  | { status: "DECLINED"; preview: AgentSessionPreview }
  | { status: "UNAVAILABLE"; reason: string }
  | { status: "NO_CONNECTION"; reason: string }
  | {
      status: "CONNECTION_REQUIRED";
      connections: AgentSessionConnection[];
    };

type Choice =
  | { connection: AgentSessionConnection }
  | Exclude<AgentSessionStart, { status: "STARTED" | "DECLINED" }>;

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function optionalText(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || nonEmpty(value);
}

export function validateConnectionChoice(options: AgentSessionApproval): void {
  if (typeof options.approve !== "function")
    throw new TypeError("approve must be a function");
  if (options.connectionId !== undefined && !nonEmpty(options.connectionId))
    throw new TypeError("connectionId must be a nonempty string");
  if (options.vendor !== undefined && !nonEmpty(options.vendor))
    throw new TypeError("vendor must be a nonempty string");
}

/** Reads an agent-session prompt, refusing one that does not match the public contract. */
export function readPrompt(value: unknown):
  | { available: false; reason: string }
  | {
      available: true;
      untrustedText: string;
      promptDigest: string;
      withheldValues: number;
      target: AgentSessionTarget;
      connections: AgentSessionConnection[];
    } {
  if (!isObject(value))
    throw protocol("the agent-session prompt is not an object");
  if (value.status === "UNAVAILABLE") {
    if (!nonEmpty(value.reason))
      throw protocol("an unavailable agent-session prompt has no reason");
    return { available: false, reason: value.reason };
  }
  if (value.status !== "AVAILABLE")
    throw protocol("the agent-session prompt has an unknown status");
  const target = value.target;
  if (
    typeof value.untrusted_text !== "string" ||
    !nonEmpty(value.prompt_digest) ||
    !Number.isSafeInteger(value.withheld_values) ||
    (value.withheld_values as number) < 0 ||
    !isObject(target) ||
    !nonEmpty(target.repository_id) ||
    !nonEmpty(target.repository_full_name) ||
    !Number.isSafeInteger(target.github_repository_id) ||
    !Number.isSafeInteger(target.pull_request_number) ||
    !nonEmpty(target.head_sha)
  )
    throw protocol(
      "the agent-session prompt does not match the public contract",
    );
  const listed = value.connections ?? [];
  if (
    !Array.isArray(listed) ||
    listed.some(
      (item) =>
        !isObject(item) ||
        !nonEmpty(item.id) ||
        !nonEmpty(item.vendor) ||
        !optionalText(item.billing_account) ||
        !optionalText(item.credential_generation),
    )
  )
    throw protocol("the agent-session prompt lists a malformed connection");
  const connections = listed as AgentSessionConnection[];
  const ids = new Set(connections.map((item) => item.id.toLowerCase()));
  if (ids.size !== connections.length)
    throw protocol("the agent-session prompt lists a connection twice");
  return {
    available: true,
    untrustedText: value.untrusted_text,
    promptDigest: value.prompt_digest,
    withheldValues: value.withheld_values as number,
    target: target as unknown as AgentSessionTarget,
    connections,
  };
}

/** Picks the caller's connection from those the prompt lists, never a default among several. */
export function chooseConnection(
  connections: AgentSessionConnection[],
  options: Pick<AgentSessionApproval, "connectionId" | "vendor">,
): Choice {
  if (connections.length === 0)
    return {
      status: "NO_CONNECTION",
      reason: "no active vendor connection allowlists the target repository",
    };
  let candidates = connections;
  if (options.connectionId !== undefined) {
    const chosen = options.connectionId.toLowerCase();
    candidates = candidates.filter((item) => item.id.toLowerCase() === chosen);
    if (candidates.length === 0)
      return {
        status: "NO_CONNECTION",
        reason:
          "connectionId is not a connection that allowlists the target repository",
      };
  }
  if (options.vendor !== undefined) {
    candidates = candidates.filter((item) => item.vendor === options.vendor);
    if (candidates.length === 0)
      return {
        status: "NO_CONNECTION",
        reason: `no listed connection runs ${options.vendor}`,
      };
  }
  const [only, ...rest] = candidates;
  if (only === undefined || rest.length > 0)
    return { status: "CONNECTION_REQUIRED", connections: candidates };
  return { connection: only };
}

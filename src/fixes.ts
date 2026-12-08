import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

const MAX_FINDINGS = 20;
const MAX_NOTE_CHARS = 2000;

/**
 * Refuses locally what the `request_reverification` tool would refuse on its
 * arguments: a commit SHA that is not 40 hex characters, a finding count
 * outside 1 to 20, duplicate finding IDs, or a note outside 1 to 2000
 * characters. Sending one anyway is not free: it spends the three-request MCP
 * handshake and counts against the tool's per-head and per-pull-request
 * allowance.
 */
function refusedReverification(args: ReverificationRequest): void {
  if (!/^[0-9a-fA-F]{40}$/.test(args.commit_sha))
    throw new TypeError("commit_sha must be a full 40-character commit SHA");
  if (args.finding_ids.length < 1 || args.finding_ids.length > MAX_FINDINGS)
    throw new TypeError(
      `request re-verification of 1 to ${MAX_FINDINGS} findings`,
    );
  if (new Set(args.finding_ids).size !== args.finding_ids.length)
    throw new TypeError("finding_ids must be distinct");
  if (
    args.note !== undefined &&
    (args.note.length < 1 || args.note.length > MAX_NOTE_CHARS)
  )
    throw new TypeError(`note must be 1 to ${MAX_NOTE_CHARS} characters`);
}

/** Fix context and pushed-head verification. Tool refusals retain isError. */
export class FixesClient extends McpTools {
  listOpenFindings(
    repository: string,
    pullRequestNumber: number,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    return this.call("list_open_findings", {
      repository,
      pull_request_number: pullRequestNumber,
      organization_id: options.organization_id,
    });
  }
  getFixContext(
    findingId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    return this.call("get_fix_context", {
      finding_id: findingId,
      organization_id: options.organization_id,
    });
  }
  /** Refuses locally on the arguments the tool would refuse. */
  async requestReverification(
    args: ReverificationRequest,
  ): Promise<KnowledgeResult> {
    refusedReverification(args);
    return this.call("request_reverification", args);
  }
  getReverification(
    requestId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    return this.call("get_reverification", {
      request_id: requestId,
      organization_id: options.organization_id,
    });
  }
}

import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMMIT_SHA = /^[0-9a-fA-F]{40}$/;
const MAX_FINDINGS = 20;
const MAX_NOTE_LENGTH = 2_000;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

function reverificationArguments(
  request: ReverificationRequest,
): Record<string, unknown> {
  if (!isUuid(request.review_id))
    throw new TypeError("review_id must be a UUID");
  if (
    typeof request.commit_sha !== "string" ||
    !COMMIT_SHA.test(request.commit_sha)
  )
    throw new TypeError(
      "commit_sha must be a full 40-character hexadecimal SHA",
    );
  const ids: unknown = request.finding_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_FINDINGS)
    throw new TypeError(`finding_ids must contain 1 to ${MAX_FINDINGS} UUIDs`);
  const findingIds: string[] = ids.map((id: unknown) => {
    if (!isUuid(id))
      throw new TypeError(`finding_ids must contain 1 to ${MAX_FINDINGS} UUIDs`);
    return id;
  });
  const uniqueFindingIds = new Set(findingIds.map((id) => id.toLowerCase()));
  if (uniqueFindingIds.size !== findingIds.length)
    throw new TypeError("finding_ids must be distinct");

  const sent: Record<string, unknown> = {
    review_id: request.review_id,
    finding_ids: findingIds,
    commit_sha: request.commit_sha,
  };
  if (request.note !== undefined) {
    if (typeof request.note !== "string")
      throw new TypeError(`note must be 1 to ${MAX_NOTE_LENGTH} characters`);
    const noteLength = [...request.note].length;
    if (noteLength < 1 || noteLength > MAX_NOTE_LENGTH)
      throw new TypeError(`note must be 1 to ${MAX_NOTE_LENGTH} characters`);
    sent.note = request.note;
  }
  if (request.organization_id !== undefined)
    sent.organization_id = request.organization_id;
  return sent;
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
  async requestReverification(
    args: ReverificationRequest,
  ): Promise<KnowledgeResult> {
    return this.call(
      "request_reverification",
      reverificationArguments(args),
    );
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

import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

const MAX_FINDINGS = 20;
const MAX_NOTE_CHARACTERS = 2_000;
// The tool takes a full commit in either case, unlike the lowercase tested_sha
// a coverage upload takes.
const COMMIT_SHA = /^[0-9a-fA-F]{40}$/;

function identity(value: unknown, name: string): string {
  if (typeof value !== "string" || value === "")
    throw new TypeError(`${name} must be a nonempty string`);
  return value;
}

/**
 * Builds the tool arguments, refusing locally what the tool would refuse: a
 * commit that is not a full 40-character hexadecimal SHA, a finding list
 * outside 1 to 20 distinct IDs, or a note outside 1 to 2,000 characters. The
 * server keeps a request allowance per finding and per pull request, and a
 * write it cannot confirm is not proof that nothing was recorded, so a request
 * it would refuse on its arguments alone is never worth sending.
 */
function reverificationArguments(
  request: ReverificationRequest,
): Record<string, unknown> {
  const reviewId = identity(request.review_id, "review_id");
  const ids = request.finding_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_FINDINGS)
    throw new TypeError(
      `finding_ids must name 1 to ${MAX_FINDINGS} findings of one review`,
    );
  // A copy, so the list sent is the list this call was given.
  const findings = ids.map((id, index) =>
    identity(id, `finding_ids[${index}]`),
  );
  if (new Set(findings).size !== findings.length)
    throw new TypeError("finding_ids must name distinct findings");
  if (!COMMIT_SHA.test(request.commit_sha))
    throw new TypeError(
      "commit_sha must be a full 40-character hexadecimal commit SHA",
    );
  const note = request.note;
  const sent: Record<string, unknown> = {
    review_id: reviewId,
    finding_ids: findings,
    commit_sha: request.commit_sha,
  };
  if (note !== undefined && note !== null) {
    // The limit counts characters, so count code points rather than the two
    // UTF-16 units a surrogate pair spends.
    const characters = typeof note === "string" ? [...note].length : 0;
    if (characters < 1 || characters > MAX_NOTE_CHARACTERS)
      throw new TypeError(
        `note must be 1 to ${MAX_NOTE_CHARACTERS} characters`,
      );
    sent.note = note;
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
  /** Invalid arguments reject with a `TypeError` and send no request. */
  async requestReverification(
    args: ReverificationRequest,
  ): Promise<KnowledgeResult> {
    return this.call("request_reverification", reverificationArguments(args));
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

import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";
import {
  boundedText,
  commitSha,
  distinctUuids,
  optionalUuid,
  ownerName,
  positiveInteger,
  uuid,
} from "./validate.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

/** Fix context and pushed-head verification. Tool refusals retain isError. */
export class FixesClient extends McpTools {
  /**
   * Refuses locally, before any request, a repository that is not `owner/name`
   * or a pull request number that is not a whole number of at least 1.
   */
  async listOpenFindings(
    repository: string,
    pullRequestNumber: number,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    ownerName(repository);
    positiveInteger("pullRequestNumber", pullRequestNumber);
    optionalUuid("organization_id", options.organization_id);
    return this.call("list_open_findings", {
      repository,
      pull_request_number: pullRequestNumber,
      organization_id: options.organization_id,
    });
  }
  /** Refuses locally a finding or organization ID that is not a UUID. */
  async getFixContext(
    findingId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    uuid("findingId", findingId);
    optionalUuid("organization_id", options.organization_id);
    return this.call("get_fix_context", {
      finding_id: findingId,
      organization_id: options.organization_id,
    });
  }
  /**
   * Refuses locally what the tool documents as invalid: a review or
   * organization ID that is not a UUID, a commit that is not a full SHA, 1 to
   * 20 distinct finding IDs, or a note outside 1 to 2,000 characters.
   */
  async requestReverification(
    args: ReverificationRequest,
  ): Promise<KnowledgeResult> {
    uuid("review_id", args.review_id);
    distinctUuids("finding_ids", args.finding_ids, 20);
    commitSha("commit_sha", args.commit_sha);
    if (args.note !== undefined) boundedText("note", args.note, 2000);
    optionalUuid("organization_id", args.organization_id);
    return this.call("request_reverification", args);
  }
  /** Refuses locally a request or organization ID that is not a UUID. */
  async getReverification(
    requestId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    uuid("requestId", requestId);
    optionalUuid("organization_id", options.organization_id);
    return this.call("get_reverification", {
      request_id: requestId,
      organization_id: options.organization_id,
    });
  }
}

import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export interface ReverificationRequest extends McpTarget {
  review_id: string;
  finding_ids: string[];
  commit_sha: string;
  note?: string;
}

const REPOSITORY = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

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
    if (typeof repository !== "string" || !REPOSITORY.test(repository))
      throw new TypeError("repository must be owner/name");
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1)
      throw new TypeError("pullRequestNumber must be an integer of at least 1");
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
  requestReverification(args: ReverificationRequest): Promise<KnowledgeResult> {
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

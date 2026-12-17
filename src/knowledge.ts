import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";
import {
  boundedText,
  commitSha,
  optionalUuid,
  repositoryPath,
  uuid,
} from "./validate.js";

export type { KnowledgeResult, RepositoryKnowledge } from "./mcp.js";

import type { RepositoryKnowledge } from "./mcp.js";

const MAX_QUESTION_CHARACTERS = 4000;

/**
 * Refuses locally what the `ask_codebase` tool would refuse on its arguments:
 * a repository that is not a full path, a commit that is not a full SHA, a
 * question outside 1 to 4,000 characters, or an organization that is not a UUID.
 * Each question spends model credits, so a request that cannot succeed is never sent.
 */
function checkAskCodebase(
  args: RepositoryKnowledge & { question: string },
): void {
  repositoryPath(args.repository);
  if (args.commit !== undefined && args.commit !== null)
    commitSha("commit", args.commit);
  boundedText("question", args.question, MAX_QUESTION_CHARACTERS);
  optionalUuid("organization_id", args.organization_id);
}

/** Published knowledge operations through the scoped MCP server. */
export class KnowledgeClient extends McpTools {
  /**
   * @deprecated The hosted Proofline server refuses this call. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  listWikiPages(args: RepositoryKnowledge): Promise<KnowledgeResult> {
    return this.call("list_wiki_pages", args);
  }
  /**
   * @deprecated The hosted Proofline server refuses this call. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  getWikiPage(
    args: RepositoryKnowledge & { page_key: string },
  ): Promise<KnowledgeResult> {
    return this.call("get_wiki_page", args);
  }
  async askCodebase(
    args: RepositoryKnowledge & { question: string },
  ): Promise<KnowledgeResult> {
    checkAskCodebase(args);
    return this.call("ask_codebase", args);
  }
  /** Refuses locally an environment or organization ID that is not a UUID. */
  async getArchitectureDocument(
    environmentId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    uuid("environmentId", environmentId);
    optionalUuid("organization_id", options.organization_id);
    return this.call("get_architecture_document", {
      environment_id: environmentId,
      organization_id: options.organization_id,
    });
  }
  /**
   * @deprecated The hosted Proofline server refuses this call. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  getPlan(planId: string, options: McpTarget = {}): Promise<KnowledgeResult> {
    return this.call("get_plan", {
      plan_id: planId,
      organization_id: options.organization_id,
    });
  }
  /**
   * @deprecated The hosted Proofline server refuses this call. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  startPlanImplementation(
    planId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    return this.call("start_plan_implementation", {
      plan_id: planId,
      organization_id: options.organization_id,
    });
  }
  /**
   * @deprecated The hosted Proofline server refuses this call. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  getPlanImplementation(
    implementationId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    return this.call("get_plan_implementation", {
      implementation_id: implementationId,
      organization_id: options.organization_id,
    });
  }
}

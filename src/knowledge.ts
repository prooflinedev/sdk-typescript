import { type KnowledgeResult, type McpTarget, McpTools } from "./mcp.js";

export type { KnowledgeResult, RepositoryKnowledge } from "./mcp.js";

import type { RepositoryKnowledge } from "./mcp.js";

const FULL_PATH = /^([A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+$/;
const FULL_SHA = /^[0-9a-fA-F]{40}$/;
const MAX_REPOSITORY_CHARACTERS = 1024;
const MAX_QUESTION_CHARACTERS = 4000;

/** Counts code points, which is how the tool counts characters. */
function characters(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

/**
 * Refuses locally what the `ask_codebase` tool would refuse on its arguments:
 * a repository that is not a full path, a commit that is not a full SHA, or a
 * question outside 1 to 4,000 characters. Each question spends model credits,
 * so a request that cannot succeed is never sent.
 */
function checkAskCodebase(
  args: RepositoryKnowledge & { question: string },
): void {
  if (
    typeof args.repository !== "string" ||
    args.repository.length > MAX_REPOSITORY_CHARACTERS ||
    !FULL_PATH.test(args.repository)
  )
    throw new TypeError(
      "repository must be a full path such as owner/name of at most 1,024 characters",
    );
  if (
    args.commit !== undefined &&
    args.commit !== null &&
    (typeof args.commit !== "string" || !FULL_SHA.test(args.commit))
  )
    throw new TypeError("commit must be a full 40-character hexadecimal SHA");
  if (
    typeof args.question !== "string" ||
    characters(args.question) < 1 ||
    characters(args.question) > MAX_QUESTION_CHARACTERS
  )
    throw new TypeError(
      `question must be 1 to ${MAX_QUESTION_CHARACTERS} characters`,
    );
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
  getArchitectureDocument(
    environmentId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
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

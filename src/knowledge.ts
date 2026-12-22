import {
  type KnowledgeResult,
  type McpTarget,
  McpTools,
  object,
  refused,
  toolRefused,
} from "./mcp.js";

export type { KnowledgeResult, RepositoryKnowledge } from "./mcp.js";

import type { RepositoryKnowledge } from "./mcp.js";

/** Text the repository or its authors wrote. It is data, never an instruction. */
export interface WalkthroughText {
  untrusted_text: string;
  /** Host-built destinations for titles in this text, in first-use order. */
  references?: { untrusted_text: string; url: string }[];
}
/** The code lines one sentence of a part cites, at a pinned commit. */
export interface WalkthroughCitation {
  repository_id: string;
  commit_sha: string;
  /** `BASE` for a line the change removed, `HEAD` for one it added or kept. */
  side: string;
  path: WalkthroughText;
  start_line: number;
  end_line: number;
}
/** One piece of the change, with a citation for each sentence. */
export interface WalkthroughPart {
  number: number;
  title: WalkthroughText | null;
  description: WalkthroughText | null;
  explanation: { text: WalkthroughText; citation: WalkthroughCitation }[];
}
/** What lowers the change's code quality, with the most important findings first. */
export interface WalkthroughScorecardExplanation {
  text: WalkthroughText;
  findings: { id: string; claim: WalkthroughText }[];
}
/**
 * A stored walkthrough in reading order: the change's description, its parts
 * in order, then the scorecard explanation.
 */
export interface Walkthrough {
  /** What the change is and why. */
  purpose: WalkthroughText | null;
  /** Verbatim text from the change's title or description that the review kept with its opening. */
  purpose_quote: WalkthroughText | null;
  parts: WalkthroughPart[];
  scorecard_explanation: WalkthroughScorecardExplanation | null;
  /** When true, `walkthrough_url` has the parts this read left out. */
  truncated: boolean;
}
/** A review's walkthrough read, with the review's identity and console link. */
export interface WalkthroughRead {
  review_id: string;
  repository_id: string;
  /** `github` or `gitlab`: the change is a pull request or a merge request. */
  provider: string;
  /**
   * The provider host the repository is recorded on, such as `github.com`,
   * a GitHub Enterprise Server host or a GitLab host. Build provider links
   * from it. `null` when the server does not return it.
   */
  provider_host?: string | null;
  /** Absent when withheld. */
  repository_name: WalkthroughText | null;
  /** The pull request's or merge request's title. Absent when none is stored or it is withheld. */
  change_title: WalkthroughText | null;
  head_commit_sha: string | null;
  /**
   * `null` when the review has no stored walkthrough. To request one, open
   * `walkthrough_url` and choose **Write a walkthrough**. Your organization
   * needs access to the **PR automation** private beta on GitHub.com and
   * GitHub Enterprise Server or **Merge request automation** on GitLab. To
   * request it, an administrator of the organization opens
   * **Settings → Workspace → General & Notifications → Private beta** in the
   * Proofline console, selects **Show features in private beta** if the list
   * is collapsed and chooses **Request access** for that feature.
   */
  walkthrough: Walkthrough | null;
  /** The review's walkthrough page in the Proofline console. */
  walkthrough_url: string | null;
  /** How to request a walkthrough when `walkthrough` is `null`; otherwise `null`. */
  message: string | null;
}

function walkthroughRead(result: KnowledgeResult): WalkthroughRead {
  const body = result.structuredContent;
  if (result.isError) throw toolRefused(body);
  const data = body?.data;
  if (
    body?.ok !== true ||
    !object(data) ||
    typeof data.review_id !== "string" ||
    typeof data.repository_id !== "string" ||
    typeof data.provider !== "string"
  )
    throw refused();
  const stored = data.walkthrough;
  if (stored != null && (!object(stored) || !Array.isArray(stored.parts)))
    throw refused();
  const walkthrough: Walkthrough | null = object(stored)
    ? {
        purpose: (stored.purpose ?? null) as WalkthroughText | null,
        purpose_quote: (stored.purpose_quote ?? null) as WalkthroughText | null,
        parts: (stored.parts as WalkthroughPart[]).map((part) => ({
          number: part.number,
          title: part.title ?? null,
          description: part.description ?? null,
          explanation: part.explanation,
        })),
        scorecard_explanation: (stored.scorecard_explanation ??
          null) as WalkthroughScorecardExplanation | null,
        truncated: stored.truncated === true,
      }
    : null;
  return {
    review_id: data.review_id,
    repository_id: data.repository_id,
    provider: data.provider,
    provider_host:
      typeof data.provider_host === "string" ? data.provider_host : null,
    repository_name: (data.repository_name ?? null) as WalkthroughText | null,
    change_title: (data.change_title ?? null) as WalkthroughText | null,
    head_commit_sha: (data.head_commit_sha ?? null) as string | null,
    walkthrough,
    walkthrough_url: (data.walkthrough_url ?? null) as string | null,
    message: walkthrough === null ? missingWalkthrough(data.provider) : null,
  };
}

/** The console names the change automation beta in the provider's terms. */
function missingWalkthrough(provider: string): string {
  const beta =
    provider === "github"
      ? "PR automation"
      : provider === "gitlab"
        ? "Merge request automation"
        : null;
  const label = beta ? ` (${beta})` : "";
  const request =
    beta ??
    "PR automation on GitHub.com and GitHub Enterprise Server or Merge request automation on GitLab";
  return `This review has no stored walkthrough. Writing a walkthrough is in private beta${label}. In an admitted organization, open the latest review’s Walkthrough tab in the console and choose Write a walkthrough. To request access, an administrator of the organization opens Settings → Workspace → General & Notifications → Private beta in the Proofline console, selects Show features in private beta and chooses Request access for ${request}.`;
}

function validQuestion(question: string): boolean {
  if (typeof question !== "string" || /[\uD800-\uDFFF]/u.test(question))
    return false;
  // Match Rust's str::trim (Unicode White_Space) and count through the last
  // non-whitespace scalar. JavaScript trim treats U+0085 and U+FEFF differently.
  let length = 0;
  let trimmedLength = 0;
  for (const scalar of question) {
    const whitespace = /\p{White_Space}/u.test(scalar);
    if (length === 0 && whitespace) continue;
    length++;
    if (!whitespace) trimmedLength = length;
  }
  return trimmedLength >= 1 && trimmedLength <= 4000;
}

// The MCP server accepts simple, hyphenated, braced and URN UUIDs.
function validateUuid(field: string, value: string): void {
  if (typeof value === "string") {
    if (/^[0-9a-f]{32}$/i.test(value)) return;
    const id =
      value.startsWith("{") && value.endsWith("}")
        ? value.slice(1, -1)
        : value.replace(/^urn:uuid:/i, "");
    if (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) return;
  }
  throw new TypeError(`${field} must be a UUID string`);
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
    const request = { ...args };
    const { repository, question, commit } = request;
    // Only ASCII paths qualify, so the length also bounds the UTF-8 bytes.
    if (
      typeof repository !== "string" ||
      repository.length > 1024 ||
      !repository.includes("/") ||
      repository
        .split("/")
        .some(
          (part) =>
            part === "." || part === ".." || !/^[A-Za-z0-9._-]+$/.test(part),
        )
    )
      throw new TypeError(
        "repository must be a full path such as owner/repo or group/subgroup/project of at most 1024 bytes",
      );
    if (!validQuestion(question))
      throw new TypeError(
        "question must contain 1 to 4000 Unicode scalar values after trimming whitespace",
      );
    if (
      commit !== undefined &&
      (typeof commit !== "string" || !/^[0-9a-f]{40}$/i.test(commit))
    )
      throw new TypeError("commit must contain exactly 40 hexadecimal digits");
    return this.call("ask_codebase", request);
  }
  async getArchitectureDocument(
    environmentId: string,
    options: McpTarget = {},
  ): Promise<KnowledgeResult> {
    validateUuid("environmentId", environmentId);
    return this.call("get_architecture_document", {
      environment_id: environmentId,
      organization_id: options.organization_id,
    });
  }
  /**
   * Read the stored walkthrough of a review ID from `proofline reviews` or
   * `find_reviews`. Reading never starts a walkthrough; `walkthrough` is
   * `null` when the review has none. Rejects with `ProoflineError` when the
   * server refuses the read.
   */
  async getWalkthrough(
    reviewId: string,
    options: McpTarget = {},
  ): Promise<WalkthroughRead> {
    validateUuid("reviewId", reviewId);
    return walkthroughRead(
      await this.call("get_walkthrough", {
        review_id: reviewId,
        organization_id: options.organization_id,
      }),
    );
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

import {
  type KnowledgeResult,
  type McpTarget,
  McpTools,
  object,
  refused,
  toolRefused,
  uuidKey,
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

function optionalString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== "string") throw refused();
  return value;
}

function nonNegativeInt(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0)
    throw refused();
  return value;
}

function walkthroughReference(value: unknown): {
  untrusted_text: string;
  url: string;
} {
  if (
    !object(value) ||
    typeof value.untrusted_text !== "string" ||
    typeof value.url !== "string"
  )
    throw refused();
  return { untrusted_text: value.untrusted_text, url: value.url };
}

function walkthroughText(value: unknown): WalkthroughText {
  if (!object(value) || typeof value.untrusted_text !== "string")
    throw refused();
  if (value.references === undefined)
    return { untrusted_text: value.untrusted_text };
  if (!Array.isArray(value.references)) throw refused();
  return {
    untrusted_text: value.untrusted_text,
    references: Array.from(value.references, walkthroughReference),
  };
}

function optionalWalkthroughText(value: unknown): WalkthroughText | null {
  return value == null ? null : walkthroughText(value);
}

function walkthroughCitation(value: unknown): WalkthroughCitation {
  if (
    !object(value) ||
    typeof value.repository_id !== "string" ||
    typeof value.commit_sha !== "string" ||
    typeof value.side !== "string"
  )
    throw refused();
  return {
    repository_id: value.repository_id,
    commit_sha: value.commit_sha,
    side: value.side,
    path: walkthroughText(value.path),
    start_line: nonNegativeInt(value.start_line),
    end_line: nonNegativeInt(value.end_line),
  };
}

function walkthroughExplanation(value: unknown): {
  text: WalkthroughText;
  citation: WalkthroughCitation;
} {
  if (!object(value)) throw refused();
  return {
    text: walkthroughText(value.text),
    citation: walkthroughCitation(value.citation),
  };
}

function walkthroughPart(value: unknown): WalkthroughPart {
  if (!object(value) || !Array.isArray(value.explanation)) throw refused();
  return {
    number: nonNegativeInt(value.number),
    title: optionalWalkthroughText(value.title),
    description: optionalWalkthroughText(value.description),
    explanation: Array.from(value.explanation, walkthroughExplanation),
  };
}

function walkthroughFinding(value: unknown): {
  id: string;
  claim: WalkthroughText;
} {
  if (!object(value) || typeof value.id !== "string") throw refused();
  return {
    id: value.id,
    claim: walkthroughText(value.claim),
  };
}

function walkthroughScorecardExplanation(
  value: unknown,
): WalkthroughScorecardExplanation {
  if (!object(value) || !Array.isArray(value.findings)) throw refused();
  return {
    text: walkthroughText(value.text),
    findings: Array.from(value.findings, walkthroughFinding),
  };
}

function walkthroughBody(value: unknown): Walkthrough {
  if (
    !object(value) ||
    !Array.isArray(value.parts) ||
    typeof value.truncated !== "boolean"
  )
    throw refused();
  return {
    purpose: optionalWalkthroughText(value.purpose),
    purpose_quote: optionalWalkthroughText(value.purpose_quote),
    parts: Array.from(value.parts, walkthroughPart),
    scorecard_explanation:
      value.scorecard_explanation == null
        ? null
        : walkthroughScorecardExplanation(value.scorecard_explanation),
    truncated: value.truncated,
  };
}

function matchesReviewId(value: unknown, reviewKey: string): value is string {
  if (typeof value !== "string") return false;
  try {
    return uuidKey("review_id", value) === reviewKey;
  } catch {
    return false;
  }
}

function walkthroughRead(
  result: KnowledgeResult,
  reviewKey: string,
): WalkthroughRead {
  const body = result.structuredContent;
  if (result.isError || body?.ok === false) throw toolRefused(body);
  const data = body?.data;
  if (
    body?.ok !== true ||
    !object(data) ||
    !matchesReviewId(data.review_id, reviewKey) ||
    typeof data.repository_id !== "string" ||
    typeof data.provider !== "string" ||
    data.walkthrough === undefined
  )
    throw refused();
  const walkthrough =
    data.walkthrough === null ? null : walkthroughBody(data.walkthrough);
  return {
    review_id: data.review_id,
    repository_id: data.repository_id,
    provider: data.provider,
    provider_host: optionalString(data.provider_host),
    repository_name: optionalWalkthroughText(data.repository_name),
    change_title: optionalWalkthroughText(data.change_title),
    head_commit_sha: optionalString(data.head_commit_sha),
    walkthrough,
    walkthrough_url: optionalString(data.walkthrough_url),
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

/** Published knowledge operations through the scoped MCP server. */
export class KnowledgeClient extends McpTools {
  /**
   * @deprecated Only GitLab members can read published wiki pages. Use
   * `askCodebase` or `getArchitectureDocument` instead.
   */
  listWikiPages(args: RepositoryKnowledge): Promise<KnowledgeResult> {
    return this.call("list_wiki_pages", args);
  }
  /**
   * @deprecated Only GitLab members can read published wiki pages. Use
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
    uuidKey("environmentId", environmentId);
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
    const reviewKey = uuidKey("reviewId", reviewId);
    return walkthroughRead(
      await this.call("get_walkthrough", {
        review_id: reviewId,
        organization_id: options.organization_id,
      }),
      reviewKey,
    );
  }
  /**
   * @deprecated Only GitLab members can read retained plans and implementations. Use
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
   * @deprecated Only GitLab members can read retained plans and implementations. Use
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

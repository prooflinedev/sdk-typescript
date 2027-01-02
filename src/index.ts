import {
  type AgentSessionApproval,
  type AgentSessionPreview,
  type AgentSessionStart,
  chooseConnection,
  readPrompt,
  validateConnectionChoice,
} from "./agents.js";

export type {
  AgentSession,
  AgentSessionApproval,
  AgentSessionConnection,
  AgentSessionPreview,
  AgentSessionStart,
  AgentSessionTarget,
  AgentVendor,
} from "./agents.js";

import { FixesClient } from "./fixes.js";

export {
  type FindingSource,
  groupReviewFindings,
  type ReviewFindingGroup,
  type ReviewFindingOccurrence,
} from "./findings.js";
export type { ReverificationRequest } from "./fixes.js";

import { type CoverageFilesUpload, readCoverageFiles } from "./coverage.js";

export type { CoverageFile, CoverageFilesUpload } from "./coverage.js";
export type { EnvironmentFinding } from "./environment-checks.js";

import {
  checkedWithoutReceipt,
  type EnvironmentFinding,
  environmentFindings,
  FINDING_WITHHELD,
  FINDING_WITHHELD_REASON,
  findingWithheld,
  validEnvironmentFindings,
} from "./environment-checks.js";
import { McpClient } from "./mcp.js";

export type { McpTarget } from "./mcp.js";

import { KnowledgeClient } from "./knowledge.js";

export type {
  KnowledgeResult,
  RepositoryKnowledge,
  Walkthrough,
  WalkthroughCitation,
  WalkthroughPart,
  WalkthroughRead,
  WalkthroughScorecardExplanation,
  WalkthroughText,
} from "./knowledge.js";
export {
  type ReviewMarkdownOptions,
  renderReviewMarkdown,
} from "./review-markdown.js";
export {
  renderReviewSarif,
  type SarifLocationStatus,
  type SarifOptions,
  type SarifReport,
} from "./sarif.js";
export { renderWalkthroughMarkdown } from "./walkthrough.js";

import {
  decodeExport,
  type ExportPage,
  type ExportParameters,
  splitCsvHeader,
  validateExport,
} from "./exports.js";

export type { ExportPage, ExportParameters } from "./exports.js";

import {
  type GetAgentSessionPromptParameters,
  type ListPullRequestReviewsParameters,
  type ListReviewsParameters,
  Operations,
  type UploadCoverageReportsParameters,
} from "./operations.js";
import {
  type Recheck,
  type RecheckWaitResult,
  type WaitForRecheckOptions,
  waitForRecheck,
} from "./rechecks.js";
import type { components } from "./schema.js";
import {
  type ClientOptions,
  requireUuid,
  sleep,
  Transport,
} from "./transport.js";

export type * from "./operations.js";
export type {
  Recheck,
  RecheckWaitResult,
  WaitForRecheckOptions,
} from "./rechecks.js";
export type { components, operations, paths } from "./schema.js";
export type {
  ClientOptions,
  ConfigurationProblem,
  NotModified,
  ProblemFields,
  RevisionResponse,
  RunNowRefusal,
} from "./transport.js";
export { ProoflineError, SecretToken } from "./transport.js";

export type Review = components["schemas"]["CustomerReviewDetail"];
export type Assessment = components["schemas"]["CustomerAssessment"];
type CodeAssessment = components["schemas"]["CustomerCodeAssessment"];
export type ReviewStatus =
  "COMPLETED" | "INCOMPLETE" | "FAILED" | "STOPPED" | "TIMED_OUT";

export interface AssessmentGaps {
  /** Empty when no assessment identity is available for this gap. */
  assessmentId: string;
  status: string;
  incompletenessKind: string | null;
  reasonCodes: string[];
  releaseEvidenceGap: string | null;
  checks: {
    name: string;
    outcome: string;
    lifecycle: string;
    detail: string | null;
    unresolvedReason: string | null;
  }[];
}

export interface ReviewOutcome {
  status: ReviewStatus;
  reviewUrl: string;
  review: Review | null;
  gaps: AssessmentGaps[];
  /**
   * What the environment checks found. `groupReviewFindings` and the findings
   * of each assessment do not hold these, and a `COMPLETED` review can have
   * them. The SDK always sets this list.
   */
  environmentFindings?: EnvironmentFinding[];
  reason: string | null;
}

export interface WaitOptions {
  timeoutMs?: number;
  /** Require the review to name this full 40- or 64-character commit SHA. */
  headCommitSha?: string;
}

export class ProoflineClient extends Operations {
  readonly #transport: Transport;
  readonly mcp: McpClient;
  readonly knowledge: KnowledgeClient;
  readonly fixes: FixesClient;

  constructor(options: ClientOptions = {}) {
    const transport = new Transport(options);
    super((method, path, parameters, body, revision) =>
      transport.request(
        method,
        path,
        {
          ...parameters,
          revisionHeaders: revision?.headers,
          acceptNotModified: revision?.notModified,
        },
        undefined,
        body,
        revision?.etag
          ? (text, headers) => ({
              body: JSON.parse(text),
              etag: headers.get("ETag"),
            })
          : undefined,
      ),
    );
    this.#transport = transport;
    this.mcp = new McpClient(transport);
    this.knowledge = new KnowledgeClient(transport);
    this.fixes = new FixesClient(transport);
  }

  /**
   * Reads one export page.
   *
   * Requires the PR automation private beta on GitHub.com and GitHub Enterprise Server
   * or Merge request automation on GitLab. Without access, the API returns 403
   * `private_beta_required`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **PR automation** on GitHub.com and GitHub Enterprise Server
   * or **Merge request automation** on GitLab.
   */
  async exportReviews(parameters: ExportParameters): Promise<ExportPage> {
    const format = validateExport(parameters);
    return this.#transport.request(
      "GET",
      "/api/v1/organizations/{org_id}/exports/{dataset}",
      parameters,
      undefined,
      undefined,
      (text, headers) =>
        decodeExport(text, headers, format, parameters.path.dataset),
      format === "csv" ? "text/csv" : "application/x-ndjson",
    );
  }

  /**
   * Follows an export's cursors, sending each page with the first call's dataset, window,
   * format and grouping. A repeated cursor raises `urn:proofline:sdk:invalid-pagination`;
   * a cursor left after `maxPages` (default 100, at most 1,000) raises
   * `urn:proofline:sdk:pagination-limit`.
   *
   * Requires the PR automation private beta on GitHub.com and GitHub Enterprise Server
   * or Merge request automation on GitLab. Without access, the API returns 403
   * `private_beta_required`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **PR automation** on GitHub.com and GitHub Enterprise Server
   * or **Merge request automation** on GitLab.
   */
  async *iterExportPages(
    parameters: ExportParameters,
    options: { maxPages?: number } = {},
  ): AsyncGenerator<ExportPage> {
    const maxPages = options.maxPages ?? 100;
    if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1_000)
      throw new TypeError("maxPages must be an integer from 1 to 1000");
    // The caller's objects can change while a page is yielded.
    const path = { ...parameters.path };
    const query = { ...parameters.query };
    let cursor = query.cursor ?? null;
    const seen = new Set<string>(cursor === null ? [] : [cursor]);
    for (let index = 0; index < maxPages; index += 1) {
      const page = await this.exportReviews({
        ...parameters,
        path,
        query: { ...query, cursor },
      });
      if (page.nextCursor === null) {
        yield page;
        return;
      }
      if (!page.nextCursor || seen.has(page.nextCursor))
        throw new ProoflineError(
          0,
          "urn:proofline:sdk:invalid-pagination",
          "the export page has no new continuation cursor",
        );
      seen.add(page.nextCursor);
      cursor = page.nextCursor;
      yield page;
    }
    throw paginationLimit(
      `Export pagination stopped at maxPages=${maxPages}. To resume, pass the last page's nextCursor as query.cursor.`,
    );
  }

  /**
   * Yields CSV or NDJSON text for one output stream, retaining the original cells
   * and one CSV header. Each nonempty chunk ends at a record boundary. CSV
   * headers must match the first page, excluding their line ending.
   *
   * Pass the iterator to `Readable.from` and `pipeline` to write an export with
   * backpressure. Pages are read on demand; pagination bounds and failures from
   * `iterExportPages` propagate, so a partial export is never reported complete.
   *
   * Requires the PR automation private beta on GitHub.com and GitHub Enterprise Server
   * or Merge request automation on GitLab. Without access, the API returns 403
   * `private_beta_required`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **PR automation** on GitHub.com and GitHub Enterprise Server
   * or **Merge request automation** on GitLab.
   */
  async *iterExportChunks(
    parameters: ExportParameters,
    options: { maxPages?: number } = {},
  ): AsyncGenerator<string> {
    let header: string | undefined;
    for await (const page of this.iterExportPages(parameters, options)) {
      let text = page.text;
      if (!text) continue;
      if (page.format === "csv") {
        const csv = splitCsvHeader(text);
        if (header === undefined) header = csv.header;
        else {
          if (csv.header !== header)
            throw new ProoflineError(
              0,
              "urn:proofline:sdk:invalid-response",
              "the CSV export header changed between pages",
            );
          text = csv.body;
        }
      }
      if (text) {
        const terminated =
          text.endsWith("\n") || (page.format === "csv" && text.endsWith("\r"));
        yield terminated ? text : `${text}\n`;
      }
    }
  }

  /**
   * Reads coverage reports from disk and uploads them in one request.
   *
   * Requires the PR automation private beta on GitHub.com and GitHub Enterprise Server
   * or Merge request automation on GitLab. Without access, the API returns 403
   * `private_beta_required`.
   *
   * An organization administrator can open the Proofline console and go to
   * Settings → Workspace → General & Notifications → Private beta.
   * If the list is collapsed, select **Show features in private beta**.
   * Select **Request access** for **PR automation** on GitHub.com and GitHub Enterprise Server
   * or **Merge request automation** on GitLab.
   */
  async uploadCoverageFiles(
    parameters: UploadCoverageReportsParameters,
    upload: CoverageFilesUpload,
  ): Promise<components["schemas"]["CoverageUploadResponse"]> {
    const orgId = parameters?.path?.org_id;
    const repoId = parameters?.path?.repo_id;
    requireUuid(orgId, "path.org_id");
    requireUuid(repoId, "path.repo_id");
    // The caller's objects can change while the files are read.
    const pinned = { ...parameters, path: { org_id: orgId, repo_id: repoId } };
    return this.uploadCoverageReports(pinned, await readCoverageFiles(upload));
  }

  /**
   * Starts a coding-agent session on a finding only after `approve` accepts
   * the exact prompt and connection, naming that prompt's digest in the start.
   *
   * Requires the Fixes private beta. Without access, the API returns 403
   * `private_beta_required`.
   */
  async startApprovedAgentSession(
    parameters: GetAgentSessionPromptParameters,
    options: AgentSessionApproval,
  ): Promise<AgentSessionStart> {
    validateConnectionChoice(options);
    // The caller's objects can change while a person reads the preview.
    const path = { ...parameters.path };
    const { approve, ...selection } = options;
    const prompt = readPrompt(await this.getAgentSessionPrompt({ path }));
    if (!prompt.available)
      return { status: "UNAVAILABLE", reason: prompt.reason };
    const choice = chooseConnection(prompt.connections, selection);
    if (!("connection" in choice)) return choice;
    const { connection } = choice;
    const preview: AgentSessionPreview = Object.freeze({
      untrustedText: prompt.untrustedText,
      promptDigest: prompt.promptDigest,
      withheldValues: prompt.withheldValues,
      target: Object.freeze({ ...prompt.target }),
      connection: Object.freeze({ ...connection }),
    });
    if ((await approve(preview)) !== true)
      return { status: "DECLINED", preview };
    const session = await this.startAgentSession(
      { path },
      {
        connection_id: connection.id,
        prompt_digest: prompt.promptDigest,
        ...(connection.credential_generation
          ? { credential_generation: connection.credential_generation }
          : {}),
      },
    );
    return { status: "STARTED", session, preview };
  }

  /**
   * Follows the review list across pages. `maxPages` defaults to 100 (at most
   * 1,000) and `maxItems` to 10,000 (at most 100,000). The path, filters and
   * initial cursor from the first call are kept on every page.
   */
  async *iterReviews(
    parameters: ListReviewsParameters,
    options: { maxPages?: number; maxItems?: number } = {},
  ): AsyncGenerator<components["schemas"]["ReviewSummary"]> {
    const { maxPages, maxItems } = reviewPageBounds(options);
    const orgId = parameters?.path?.org_id;
    requireUuid(orgId, "path.org_id");
    // The caller's objects can change while a page is yielded.
    const { query, cursor } = reviewPageQuery(parameters?.query);
    yield* reviewPages(
      (next) =>
        this.listReviews({
          path: { org_id: orgId },
          query: { ...query, cursor: next },
        }),
      cursor,
      maxPages,
      maxItems,
    );
  }

  /**
   * Follows the review runs of one pull request or merge request across pages,
   * using the same bounds and cursor checks as `iterReviews`. `maxPages`
   * defaults to 100 (at most 1,000) and `maxItems` to 10,000 (at most 100,000).
   * The repository, pull request number, filters and initial cursor from the
   * first call are kept on every page.
   */
  async *iterPullRequestReviews(
    parameters: ListPullRequestReviewsParameters,
    options: { maxPages?: number; maxItems?: number } = {},
  ): AsyncGenerator<components["schemas"]["ReviewSummary"]> {
    const { maxPages, maxItems } = reviewPageBounds(options);
    const path = parameters?.path;
    const orgId = path?.org_id;
    requireUuid(orgId, "path.org_id");
    const repository = path?.repository;
    if (
      typeof repository !== "string" ||
      repository === "" ||
      repository === "." ||
      repository === ".."
    )
      throw new TypeError(
        "path.repository must be a nonempty string without traversal segments",
      );
    const pullRequestNumber = path?.pull_request_number;
    if (!Number.isSafeInteger(pullRequestNumber) || pullRequestNumber < 1)
      throw new TypeError(
        "path.pull_request_number must be a positive safe integer",
      );
    // The caller's objects can change while a page is yielded.
    const { query, cursor } = reviewPageQuery(parameters?.query);
    yield* reviewPages(
      (next) =>
        this.listPullRequestReviews({
          path: {
            org_id: orgId,
            repository,
            pull_request_number: pullRequestNumber,
          },
          query: { ...query, cursor: next },
        }),
      cursor,
      maxPages,
      maxItems,
    );
  }

  /**
   * Waits for the exact finding or fix attempt returned by requestRecheck.
   * A timeout ends only this wait, not the server's re-check. An attempt no
   * longer in the latest 20 results remains unresolved until the deadline.
   */
  waitForRecheck(
    orgId: string,
    attempt: Recheck,
    options: WaitForRecheckOptions = {},
  ): Promise<RecheckWaitResult> {
    return waitForRecheck(
      (parameters, deadline) =>
        this.#transport.request<unknown>(
          "GET",
          "/v2/orgs/{org_id}/rechecks",
          parameters,
          deadline,
        ),
      orgId,
      attempt,
      options,
    );
  }

  async waitForReview(
    orgId: string,
    reviewId: string,
    options: WaitOptions = {},
  ): Promise<ReviewOutcome> {
    requireUuid(orgId, "orgId");
    requireUuid(reviewId, "reviewId");
    const { headCommitSha } = options;
    if (
      headCommitSha !== undefined &&
      (typeof headCommitSha !== "string" ||
        !/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(headCommitSha))
    )
      throw new TypeError(
        "headCommitSha must contain 40 or 64 hexadecimal characters",
      );
    const timeout = options.timeoutMs ?? 20 * 60_000;
    if (!Number.isFinite(timeout) || timeout < 0)
      throw new TypeError("timeoutMs must be finite and nonnegative");
    const deadline = performance.now() + timeout;
    const url = this.#transport.reviewUrl(orgId, reviewId);
    let review: Review | null = null;
    let headGap: HeadGap = null;
    const timedOut = () => {
      const observation = review
        ? `The last observed review status was ${review.status}.`
        : "It received no review.";
      return outcome(
        "TIMED_OUT",
        url,
        review,
        `The SDK stopped waiting at the ${timeout} ms timeout. ${observation}`,
        headGap,
      );
    };
    let interval = 5_000;
    for (;;) {
      if (performance.now() >= deadline) return timedOut();
      try {
        review = await this.#transport.request<Review>(
          "GET",
          "/api/v1/organizations/{org_id}/reviews/{review_id}",
          { path: { org_id: orgId, review_id: reviewId } },
          deadline,
        );
      } catch (error) {
        if (
          error instanceof ProoflineError &&
          error.type === "urn:proofline:sdk:timeout"
        )
          return timedOut();
        if (
          error instanceof ProoflineError &&
          error.status === 0 &&
          performance.now() >= deadline
        )
          return timedOut();
        throw error;
      }
      validateReview(review, reviewId);
      headGap = headCommitGap(review, headCommitSha);
      const status = terminal(review, headGap);
      if (status !== null)
        return outcome(
          status,
          url,
          review,
          status === "INCOMPLETE"
            ? review.assessment_count === 0 && review.assessments.length === 0
              ? "the code assessment is unavailable or incomplete"
              : review.status !== "INCOMPLETE"
                ? "one or more assessment results are unavailable or unknown"
                : null
            : null,
          headGap,
        );
      await sleep(
        Math.min(interval, Math.max(0, deadline - performance.now())),
      );
      interval = Math.min(interval * 2, 60_000);
    }
  }
}

import { ProoflineError } from "./transport.js";

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

// A caller's bound, not a server fault: the collection continues past it.
function paginationLimit(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:pagination-limit", detail);
}

function validReviewCursor(cursor: unknown): boolean {
  if (
    typeof cursor !== "string" ||
    !cursor ||
    /[\p{White_Space}\uFEFF]/u.test(cursor)
  )
    return false;
  for (let i = 0; i < cursor.length; i += 1) {
    const code = cursor.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return false;
  }
  return true;
}

function integerLimit(value: number, name: string, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new TypeError(`${name} must be an integer from 1 to ${max}`);
  return value;
}

type ReviewSummary = components["schemas"]["ReviewSummary"];
type ReviewPage = components["schemas"]["ReviewPage"];

function reviewPageBounds(options: { maxPages?: number; maxItems?: number }): {
  maxPages: number;
  maxItems: number;
} {
  return {
    maxPages: integerLimit(options.maxPages ?? 100, "maxPages", 1_000),
    maxItems: integerLimit(options.maxItems ?? 10_000, "maxItems", 100_000),
  };
}

function reviewPageQuery(rawQuery: ListReviewsParameters["query"]): {
  query: ListReviewsParameters["query"];
  cursor: string | null;
} {
  const query = { ...rawQuery };
  if (query.repository != null)
    requireUuid(query.repository, "query.repository");
  if (query.environment != null)
    requireUuid(query.environment, "query.environment");
  const cursor = query.cursor ?? null;
  if (cursor !== null && !validReviewCursor(cursor))
    throw new TypeError(
      "query.cursor must be a nonempty string without whitespace or ASCII control characters",
    );
  const { limit } = query;
  if (
    limit != null &&
    (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
  )
    throw new TypeError("query.limit must be an integer from 1 to 100");
  return { query, cursor };
}

async function* reviewPages(
  fetchPage: (cursor: string | null) => Promise<ReviewPage>,
  initialCursor: string | null,
  maxPages: number,
  maxItems: number,
): AsyncGenerator<ReviewSummary> {
  const seen = new Set<string>(initialCursor === null ? [] : [initialCursor]);
  let cursor = initialCursor;
  let count = 0;
  for (let index = 0; index < maxPages; index += 1) {
    const page = await fetchPage(cursor);
    if (
      !isObject(page) ||
      !Array.isArray(page.items) ||
      typeof page.truncated !== "boolean" ||
      (page.next_cursor !== undefined &&
        page.next_cursor !== null &&
        typeof page.next_cursor !== "string")
    )
      throw protocol("the review page has no typed collection metadata");
    for (const item of page.items) {
      if (count >= maxItems)
        throw paginationLimit(
          `Review pagination stopped at maxItems=${maxItems} with more reviews remaining.`,
        );
      count += 1;
      yield item;
    }
    if (!page.truncated) {
      if (page.next_cursor)
        throw protocol("the review page has an unexpected continuation cursor");
      return;
    }
    if (!page.next_cursor || seen.has(page.next_cursor))
      throw protocol("the review collection has no advancing cursor");
    if (!validReviewCursor(page.next_cursor))
      throw protocol("the review page has a malformed continuation cursor");
    seen.add(page.next_cursor);
    cursor = page.next_cursor;
  }
  throw paginationLimit(
    `Review pagination stopped at maxPages=${maxPages} with more pages remaining.`,
  );
}

const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);
const KNOWN_ASSESSMENTS = new Set([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "INCOMPLETE",
  "FAILED",
  "SUPERSEDED",
  "STOPPED",
  "EXCLUDED",
]);
const WITHHELD_MARKER = "[withheld: environment value]";

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validateReview(
  value: unknown,
  reviewId: string,
): asserts value is Review {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    // UUIDs are case-insensitive; the server answers in lowercase.
    value.id.toLowerCase() !== reviewId.toLowerCase() ||
    typeof value.status !== "string" ||
    !Number.isSafeInteger(value.assessment_count) ||
    Number(value.assessment_count) < 0 ||
    !Array.isArray(value.assessments)
  ) {
    throw protocol(
      "the review response has no valid identity or assessment envelope",
    );
  }
  if (!validEnvironmentFindings(value.investigation_findings))
    throw protocol("an environment finding is malformed");
  const assessmentIds = new Set<string>();
  for (const assessment of value.assessments) {
    if (
      !isObject(assessment) ||
      typeof assessment.id !== "string" ||
      typeof assessment.status !== "string" ||
      !isObject(assessment.checks) ||
      typeof assessment.checks.status !== "string" ||
      typeof assessment.checks.receipt_recorded !== "boolean" ||
      !Array.isArray(assessment.checks.families)
    ) {
      throw protocol("an assessment has no typed check disclosure");
    }
    if (assessmentIds.has(assessment.id))
      throw protocol("the review contains duplicate assessment identities");
    assessmentIds.add(assessment.id);
    for (const field of ["incompleteness_kind", "release_evidence_gap"]) {
      if (
        assessment[field] !== null &&
        assessment[field] !== undefined &&
        typeof assessment[field] !== "string"
      )
        throw protocol("an assessment gap is malformed");
    }
    if (!optionalTexts(assessment.reason_codes))
      throw protocol("an assessment reason code is malformed");
    for (const check of assessment.checks.families) {
      if (
        !isObject(check) ||
        typeof check.name !== "string" ||
        typeof check.outcome !== "string" ||
        typeof check.lifecycle !== "string"
      )
        throw protocol("a check result is malformed");
      for (const field of ["detail", "unresolved_reason"]) {
        if (
          check[field] !== null &&
          check[field] !== undefined &&
          typeof check[field] !== "string"
        )
          throw protocol("a check gap is malformed");
      }
    }
  }
}

/** Why an assessment's checks are not complete, or `null` when they are. */
function checkGap(review: Review, assessment: Assessment): string | null {
  if (checkedWithoutReceipt(review, assessment))
    return findingWithheld(review, assessment) ? FINDING_WITHHELD : null;
  if (!assessment.checks.receipt_recorded) return "CHECK_RECEIPT_ABSENT";
  return !COMPLETE_CHECKS.has(assessment.checks.status) ||
    assessment.checks.families.some(
      (check) =>
        !COMPLETE_CHECKS.has(check.outcome) ||
        !COMPLETE_LIFECYCLES.has(check.lifecycle),
    )
    ? "CHECKS_UNRESOLVED"
    : null;
}

const HEAD_REASONS = {
  HEAD_COMMIT_MISMATCH: "The review is pinned to another head commit.",
  HEAD_COMMIT_UNAVAILABLE: "The review names no head commit.",
};
type HeadGap = keyof typeof HEAD_REASONS | null;

function headCommitGap(review: Review, expected: string | undefined): HeadGap {
  if (expected === undefined) return null;
  const head = review.head_commit_sha;
  if (typeof head !== "string" || !head) return "HEAD_COMMIT_UNAVAILABLE";
  return head.toLowerCase() === expected.toLowerCase()
    ? null
    : "HEAD_COMMIT_MISMATCH";
}

function terminal(review: Review, headGap: HeadGap): ReviewStatus | null {
  if (headGap === "HEAD_COMMIT_MISMATCH") return "INCOMPLETE";
  if (review.status === "PENDING" || review.status === "RUNNING") return null;
  if (review.status === "SUPERSEDED") return "STOPPED";
  if (
    review.status === "FAILED" ||
    review.status === "STOPPED" ||
    review.status === "INCOMPLETE"
  )
    return review.status;
  if (
    headGap ||
    review.status !== "COMPLETED" ||
    review.assessment_count !== review.assessments.length
  )
    return "INCOMPLETE";
  if (review.assessments.length === 0) {
    const code = codeAssessment(review);
    return code?.status === "COMPLETED" &&
      !code.incompleteness_kind &&
      !code.reason_codes?.length
      ? "COMPLETED"
      : "INCOMPLETE";
  }
  return review.assessments.every(
    (assessment) =>
      assessment.status === "COMPLETED" &&
      checkGap(review, assessment) === null &&
      !assessment.reason_codes?.length &&
      !assessment.release_evidence_gap &&
      !assessment.incompleteness_kind,
  )
    ? "COMPLETED"
    : "INCOMPLETE";
}

function codeAssessment(review: Review): CodeAssessment | null {
  // A CODE result cannot replace a missing ENV result or its check receipts.
  if (review.assessment_count !== 0 || review.assessments.length !== 0)
    return null;
  const code = review.code_assessment;
  if (
    !isObject(code) ||
    typeof code.id !== "string" ||
    !code.id ||
    typeof code.base_commit_sha !== "string" ||
    !code.base_commit_sha ||
    typeof code.head_commit_sha !== "string" ||
    !code.head_commit_sha ||
    !Array.isArray(code.findings) ||
    code.findings.some((finding) => !isObject(finding)) ||
    !["PENDING", "RUNNING", "COMPLETED", "INCOMPLETE", "EXCLUDED"].includes(
      code.status,
    ) ||
    (code.incompleteness_kind !== null &&
      code.incompleteness_kind !== undefined &&
      typeof code.incompleteness_kind !== "string") ||
    !optionalTexts(code.reason_codes)
  )
    return null;
  if (
    (typeof review.head_commit_sha === "string" &&
      review.head_commit_sha.toLowerCase() !==
        code.head_commit_sha.toLowerCase()) ||
    (typeof review.base_commit_sha === "string" &&
      review.base_commit_sha.toLowerCase() !==
        code.base_commit_sha.toLowerCase()) ||
    code.findings.some((finding) => finding.risk_domain === WITHHELD_MARKER)
  )
    return null;
  return code;
}

function optionalTexts(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) &&
      value.every((item: unknown) => typeof item === "string"))
  );
}

function assessmentReasons(review: Review, assessment: Assessment): string[] {
  const reasons = [...(assessment.reason_codes ?? [])];
  if (assessment.incompleteness_kind)
    reasons.push(assessment.incompleteness_kind);
  if (assessment.release_evidence_gap)
    reasons.push(assessment.release_evidence_gap);
  const gap = checkGap(review, assessment);
  if (gap !== null) reasons.push(gap);
  if (!reasons.length)
    reasons.push(
      KNOWN_ASSESSMENTS.has(assessment.status)
        ? "ASSESSMENT_RESULT_UNAVAILABLE"
        : "UNKNOWN_ASSESSMENT_STATUS",
    );
  return reasons;
}

function unknownGap(reasonCode: string): AssessmentGaps {
  return {
    assessmentId: "",
    status: "UNKNOWN",
    incompletenessKind: null,
    reasonCodes: [reasonCode],
    releaseEvidenceGap: null,
    checks: [],
  };
}

function assessmentGaps(review: Review): AssessmentGaps[] {
  return review.assessments
    .filter(
      (assessment) =>
        assessment.status !== "COMPLETED" ||
        checkGap(review, assessment) !== null ||
        assessment.reason_codes?.length ||
        assessment.incompleteness_kind ||
        assessment.release_evidence_gap,
    )
    .map((assessment) => ({
      assessmentId: assessment.id,
      status: assessment.status,
      incompletenessKind: assessment.incompleteness_kind ?? null,
      reasonCodes: assessmentReasons(review, assessment),
      releaseEvidenceGap: assessment.release_evidence_gap ?? null,
      checks: assessment.checks.families
        .filter(
          (check) =>
            !COMPLETE_CHECKS.has(check.outcome) ||
            !COMPLETE_LIFECYCLES.has(check.lifecycle),
        )
        .map((check) => ({
          name: check.name,
          outcome: check.outcome,
          lifecycle: check.lifecycle,
          detail: check.detail ?? null,
          unresolvedReason: check.unresolved_reason ?? null,
        })),
    }));
}

function outcome(
  status: ReviewStatus,
  reviewUrl: string,
  review: Review | null,
  reason: string | null,
  headGap: HeadGap,
): ReviewOutcome {
  const gaps = review ? assessmentGaps(review) : [];
  const code = review && codeAssessment(review);
  if (
    code &&
    (code.status !== "COMPLETED" ||
      code.incompleteness_kind ||
      code.reason_codes?.length)
  ) {
    const reasons = [...(code.reason_codes ?? [])];
    if (code.incompleteness_kind) reasons.push(code.incompleteness_kind);
    gaps.push({
      assessmentId: code.id,
      status: code.status,
      incompletenessKind: code.incompleteness_kind ?? null,
      reasonCodes: reasons.length
        ? reasons
        : ["CODE_ASSESSMENT_STATE_UNAVAILABLE"],
      releaseEvidenceGap: null,
      checks: [],
    });
  }
  if (
    review &&
    review.assessment_count === 0 &&
    !review.assessments.length &&
    !code
  ) {
    gaps.push(unknownGap("CODE_ASSESSMENT_UNAVAILABLE"));
  }
  if (review && review.assessment_count !== review.assessments.length) {
    gaps.push(unknownGap("ASSESSMENT_HISTORY_UNAVAILABLE"));
  }
  const reviewReasons: string[] = [];
  // A different head's review status cannot explain this commit's outcome.
  const includeReviewStatus = headGap !== "HEAD_COMMIT_MISMATCH";
  if (
    includeReviewStatus &&
    review?.status === "INCOMPLETE" &&
    Array.isArray(review.incomplete_causes)
  ) {
    const seen = new Set<string>();
    for (const gap of gaps) {
      for (const code of gap.reasonCodes) seen.add(code);
      for (const check of gap.checks) {
        if (check.unresolvedReason) seen.add(check.unresolvedReason);
      }
    }
    for (const cause of review.incomplete_causes) {
      if (typeof cause !== "string" || !cause || seen.has(cause)) continue;
      seen.add(cause);
      reviewReasons.push(cause);
    }
  }
  if (
    includeReviewStatus &&
    review &&
    !gaps.length &&
    !reviewReasons.length &&
    ![
      "PENDING",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "STOPPED",
      "SUPERSEDED",
    ].includes(review.status)
  ) {
    reviewReasons.push("REVIEW_STATE_UNAVAILABLE");
  }
  if (review && reviewReasons.length) {
    gaps.push({
      assessmentId: "",
      status: review.status,
      incompletenessKind: null,
      reasonCodes: reviewReasons,
      releaseEvidenceGap: null,
      checks: [],
    });
  }
  if (
    status === "INCOMPLETE" &&
    gaps.some((gap) => gap.reasonCodes.includes(FINDING_WITHHELD))
  )
    reason = FINDING_WITHHELD_REASON;
  if (headGap) {
    gaps.push(unknownGap(headGap));
    reason = HEAD_REASONS[headGap];
  }
  return {
    status,
    reviewUrl,
    review,
    gaps,
    environmentFindings: review ? environmentFindings(review) : [],
    reason,
  };
}

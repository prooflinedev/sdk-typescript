import { FixesClient } from "./fixes.js";

export type { ReverificationRequest } from "./fixes.js";

import { type CoverageFilesUpload, readCoverageFiles } from "./coverage.js";

export type { CoverageFile, CoverageFilesUpload } from "./coverage.js";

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

import {
  decodeExport,
  type ExportPage,
  type ExportParameters,
  validateExport,
} from "./exports.js";

export type { ExportPage, ExportParameters } from "./exports.js";

import {
  type ListPullRequestReviewsParameters,
  type ListReviewsParameters,
  Operations,
  type UploadCoverageReportsParameters,
} from "./operations.js";
import type { components } from "./schema.js";
import { type ClientOptions, sleep, Transport } from "./transport.js";

export type * from "./operations.js";
export type { components, operations, paths } from "./schema.js";
export type {
  ClientOptions,
  ConfigurationProblem,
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
  reason: string | null;
}

export interface WaitOptions {
  timeoutMs?: number;
}

/**
 * What separates the runs a lost rerun may have created from the rest of a
 * pull request's history.
 */
export interface RerunSearch {
  /** The highest run number the history held before the rerun was sent. */
  afterRunNumber: number;
  /** The head commit of the review that was rerun. */
  headCommitSha: string;
  /** The base commit of the review that was rerun. */
  baseCommitSha: string;
  /** The stable GitHub user id of the person who sent the rerun. Leave it out for an organization token. */
  githubUserId?: number | string;
}

/** A newer rerun of the same change. Only the rerun's own response can confirm it. */
export interface RerunCandidate {
  /** The run's review identifier. */
  reviewId: string;
  /** The run's one-based ordinal within the pull request. */
  runNumber: number;
  /**
   * Whether the run reached the pull request: `PUBLISHED`, `WITHHELD`, `PUBLICATION_REQUESTED`
   * or `PUBLICATION_REFUSED`. A withheld rerun stays withheld until someone publishes it in
   * the console.
   */
  publication: string;
  /** `matching` when the run names `githubUserId`; `unrecorded` when it names no requester. */
  requester: "matching" | "unrecorded";
}

export interface RerunCandidates {
  /** The matching reruns, in the order the page lists them. */
  candidates: RerunCandidate[];
  /** Whether the history continues past the page that was read. */
  truncated: boolean;
  /** Read the next page with `query.cursor` set to this value. Null after the last page. */
  nextCursor: string | null;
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
        { ...parameters, revisionHeaders: revision?.headers },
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

  async *iterReviews(
    parameters: ListReviewsParameters,
    options: { maxPages?: number; maxItems?: number } = {},
  ): AsyncGenerator<components["schemas"]["ReviewSummary"]> {
    const maxPages = integerLimit(options.maxPages ?? 100, "maxPages", 1_000);
    const maxItems = integerLimit(
      options.maxItems ?? 10_000,
      "maxItems",
      100_000,
    );
    const orgId = parameters?.path?.org_id;
    requireUuid(orgId, "path.org_id");
    const initialQuery = { ...parameters?.query };
    if (initialQuery.repository != null)
      requireUuid(initialQuery.repository, "query.repository");
    if (initialQuery.environment != null)
      requireUuid(initialQuery.environment, "query.environment");
    let cursor = initialQuery.cursor ?? null;
    if (cursor !== null && !validReviewCursor(cursor))
      throw new TypeError(
        "query.cursor must be a nonempty string without whitespace or ASCII control characters",
      );
    const { limit } = initialQuery;
    if (
      limit != null &&
      (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    )
      throw new TypeError("query.limit must be an integer from 1 to 100");
    const seen = new Set<string>(cursor === null ? [] : [cursor]);
    let count = 0;
    for (let index = 0; index < maxPages; index += 1) {
      const page = await this.listReviews({
        ...parameters,
        path: { org_id: orgId },
        query: { ...initialQuery, cursor },
      });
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
          throw protocol(
            "the review page has an unexpected continuation cursor",
          );
        return;
      }
      if (!page.next_cursor || seen.has(page.next_cursor))
        throw protocol("the review collection has no advancing cursor");
      seen.add(page.next_cursor);
      cursor = page.next_cursor;
    }
    throw paginationLimit(
      `Review pagination stopped at maxPages=${maxPages} with more pages remaining.`,
    );
  }

  /**
   * Lists the reruns that a `rerunReview` whose response was lost may have recorded, as the
   * SDK guide's "Recover a rerun whose response was lost" describes: the runs newer than
   * `afterRunNumber` that review the same head and base commits. A candidate is never a
   * confirmation; only the rerun's own response names its review. An invalid search raises
   * `TypeError` before any request, a page or run read that does not match the contract
   * raises `urn:proofline:sdk:invalid-response`, and a server refusal of either read
   * propagates unchanged.
   */
  async findRerunCandidates(
    parameters: ListPullRequestReviewsParameters,
    search: RerunSearch,
  ): Promise<RerunCandidates> {
    if (
      !Number.isSafeInteger(search.afterRunNumber) ||
      search.afterRunNumber < 0
    )
      throw new TypeError("afterRunNumber must be a nonnegative integer");
    commitSha(search.headCommitSha, "headCommitSha");
    commitSha(search.baseCommitSha, "baseCommitSha");
    const requester =
      search.githubUserId === undefined
        ? undefined
        : String(search.githubUserId);
    if (requester !== undefined && !/^[1-9]\d*$/.test(requester))
      throw new TypeError("githubUserId must be a GitHub user id");
    const page = await this.listPullRequestReviews(parameters);
    if (
      !isObject(page) ||
      !Array.isArray(page.items) ||
      typeof page.truncated !== "boolean" ||
      (page.next_cursor !== undefined &&
        page.next_cursor !== null &&
        typeof page.next_cursor !== "string")
    )
      throw protocol("the review page has no typed collection metadata");
    if (page.truncated && !page.next_cursor)
      throw protocol("the review collection has no advancing cursor");
    if (!page.truncated && page.next_cursor)
      throw protocol("the review page has an unexpected continuation cursor");
    const candidates: RerunCandidate[] = [];
    for (const run of page.items) {
      if (!isObject(run))
        throw protocol("a run in the review page is not an object");
      const runNumber = run.run_number;
      // A run number that is not an integer addresses no run.
      if (
        typeof runNumber !== "number" ||
        !Number.isSafeInteger(runNumber) ||
        runNumber <= search.afterRunNumber ||
        run.trigger_origin !== "RERUN" ||
        run.head_commit_sha !== search.headCommitSha
      )
        continue;
      const detail = await this.getPullRequestReview({
        path: { ...parameters.path, run_number: runNumber },
      });
      if (!isObject(detail))
        throw protocol("a rerun run read is not an object");
      if (detail.base_commit_sha !== search.baseCommitSha) continue;
      const actor = detail.requested_by ?? null;
      if (
        typeof run.id !== "string" ||
        !run.id ||
        typeof run.publication !== "string" ||
        (actor !== null &&
          !(isObject(actor) && Number.isSafeInteger(actor.github_user_id)))
      )
        throw protocol("a rerun run has no typed identity or requester");
      // A run that names someone else is that person's rerun of the same change.
      if (actor !== null && String(actor.github_user_id) !== requester)
        continue;
      candidates.push({
        reviewId: run.id,
        runNumber,
        publication: run.publication,
        requester: actor === null ? "unrecorded" : "matching",
      });
    }
    return {
      candidates,
      truncated: page.truncated,
      nextCursor: page.next_cursor ?? null,
    };
  }

  async waitForReview(
    orgId: string,
    reviewId: string,
    options: WaitOptions = {},
  ): Promise<ReviewOutcome> {
    requireUuid(orgId, "orgId");
    requireUuid(reviewId, "reviewId");
    const timeout = options.timeoutMs ?? 20 * 60_000;
    if (!Number.isFinite(timeout) || timeout < 0)
      throw new TypeError("timeoutMs must be finite and nonnegative");
    const deadline = performance.now() + timeout;
    const url = this.#transport.reviewUrl(orgId, reviewId);
    let review: Review | null = null;
    const timedOut = () => {
      const observation = review
        ? `The last observed review status was ${review.status}.`
        : "It received no review.";
      return outcome(
        "TIMED_OUT",
        url,
        review,
        `The SDK stopped waiting at the ${timeout} ms timeout. ${observation}`,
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
      const status = terminal(review);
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

function requireUuid(value: unknown, field: string): void {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
  )
    throw new TypeError(`${field} must be a UUID string`);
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

function commitSha(value: unknown, name: string): void {
  if (typeof value !== "string" || !value)
    throw new TypeError(`${name} must be a nonempty commit SHA`);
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
    value.id !== reviewId ||
    typeof value.status !== "string" ||
    !Number.isSafeInteger(value.assessment_count) ||
    Number(value.assessment_count) < 0 ||
    !Array.isArray(value.assessments)
  ) {
    throw protocol(
      "the review response has no valid identity or assessment envelope",
    );
  }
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

function checkGap(assessment: Assessment): boolean {
  return (
    !assessment.checks.receipt_recorded ||
    !COMPLETE_CHECKS.has(assessment.checks.status) ||
    assessment.checks.families.some(
      (check) =>
        !COMPLETE_CHECKS.has(check.outcome) ||
        !COMPLETE_LIFECYCLES.has(check.lifecycle),
    )
  );
}

function terminal(review: Review): ReviewStatus | null {
  if (review.status === "PENDING" || review.status === "RUNNING") return null;
  if (review.status === "SUPERSEDED") return "STOPPED";
  if (
    review.status === "FAILED" ||
    review.status === "STOPPED" ||
    review.status === "INCOMPLETE"
  )
    return review.status;
  if (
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
      !checkGap(assessment) &&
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

function assessmentReasons(assessment: Assessment): string[] {
  const reasons = [...(assessment.reason_codes ?? [])];
  if (assessment.incompleteness_kind)
    reasons.push(assessment.incompleteness_kind);
  if (assessment.release_evidence_gap)
    reasons.push(assessment.release_evidence_gap);
  if (checkGap(assessment))
    reasons.push(
      assessment.checks.receipt_recorded
        ? "CHECKS_UNRESOLVED"
        : "CHECK_RECEIPT_ABSENT",
    );
  if (!reasons.length)
    reasons.push(
      KNOWN_ASSESSMENTS.has(assessment.status)
        ? "ASSESSMENT_RESULT_UNAVAILABLE"
        : "UNKNOWN_ASSESSMENT_STATUS",
    );
  return reasons;
}

function outcome(
  status: ReviewStatus,
  reviewUrl: string,
  review: Review | null,
  reason: string | null,
): ReviewOutcome {
  const gaps: AssessmentGaps[] = (review?.assessments ?? [])
    .filter(
      (assessment) =>
        assessment.status !== "COMPLETED" ||
        checkGap(assessment) ||
        assessment.reason_codes?.length ||
        assessment.incompleteness_kind ||
        assessment.release_evidence_gap,
    )
    .map((assessment) => ({
      assessmentId: assessment.id,
      status: assessment.status,
      incompletenessKind: assessment.incompleteness_kind ?? null,
      reasonCodes: assessmentReasons(assessment),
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
    gaps.push({
      assessmentId: "",
      status: "UNKNOWN",
      incompletenessKind: null,
      reasonCodes: ["CODE_ASSESSMENT_UNAVAILABLE"],
      releaseEvidenceGap: null,
      checks: [],
    });
  }
  if (review && review.assessment_count !== review.assessments.length) {
    gaps.push({
      assessmentId: "",
      status: "UNKNOWN",
      incompletenessKind: null,
      reasonCodes: ["ASSESSMENT_HISTORY_UNAVAILABLE"],
      releaseEvidenceGap: null,
      checks: [],
    });
  }
  const reviewReasons: string[] = [];
  if (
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
  return { status, reviewUrl, review, gaps, reason };
}

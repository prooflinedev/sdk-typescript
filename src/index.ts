import { FixesClient } from "./fixes.js";

export type { ReverificationRequest } from "./fixes.js";

import { type CoverageFilesUpload, readCoverageFiles } from "./coverage.js";

export type { CoverageFile, CoverageFilesUpload } from "./coverage.js";

import { McpClient } from "./mcp.js";

export type { McpTarget } from "./mcp.js";

import { KnowledgeClient } from "./knowledge.js";

export type { KnowledgeResult, RepositoryKnowledge } from "./knowledge.js";

import {
  decodeExport,
  type ExportPage,
  type ExportParameters,
} from "./exports.js";

export type { ExportPage, ExportParameters } from "./exports.js";

import {
  type ListReviewsParameters,
  Operations,
  type UploadCoverageReportsBody,
  type UploadCoverageReportsParameters,
} from "./operations.js";
import type { components } from "./schema.js";
import {
  aborted,
  type ClientOptions,
  type RequestOptions,
  sleep,
  Transport,
} from "./transport.js";

export type * from "./operations.js";
export type { components, operations, paths } from "./schema.js";
export type {
  ClientOptions,
  ConfigurationProblem,
  ProblemFields,
  RequestOptions,
  RevisionResponse,
  RunNowRefusal,
} from "./transport.js";
export { ProoflineError, SecretToken } from "./transport.js";

export type Review = components["schemas"]["CustomerReviewDetail"];
export type Assessment = components["schemas"]["CustomerAssessment"];
type CodeAssessment = components["schemas"]["CustomerCodeAssessment"];
export type ReviewStatus =
  | "COMPLETED"
  | "INCOMPLETE"
  | "FAILED"
  | "STOPPED"
  | "TIMED_OUT";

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
  signal?: AbortSignal;
  /** Invoked after each validated non-terminal poll while waiting, unless the deadline has already elapsed or the signal is aborted. */
  onPoll?: (review: Review) => void | Promise<void>;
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

  async exportReviews(
    parameters: ExportParameters,
    options: RequestOptions = {},
  ): Promise<ExportPage> {
    const format = parameters.query.format ?? "ndjson";
    if (format !== "csv" && format !== "ndjson")
      throw new TypeError("export format must be csv or ndjson");
    return this.#transport.request(
      "GET",
      "/api/v1/organizations/{org_id}/exports/{dataset}",
      parameters,
      undefined,
      undefined,
      (text, headers) =>
        decodeExport(text, headers, format, parameters.path.dataset),
      format === "csv" ? "text/csv" : "application/x-ndjson",
      undefined,
      options.signal,
    );
  }

  /**
   * Follows an export's cursors, sending each page with the first call's dataset, window,
   * format and grouping. A repeated cursor raises `urn:proofline:sdk:invalid-pagination`;
   * a cursor left after `maxPages` (default 100, at most 1,000) raises
   * `urn:proofline:sdk:pagination-limit`.
   */
  async *iterExportPages(
    parameters: ExportParameters,
    options: { maxPages?: number; signal?: AbortSignal } = {},
  ): AsyncGenerator<ExportPage> {
    const maxPages = options.maxPages ?? 100;
    if (!Number.isSafeInteger(maxPages) || maxPages < 1 || maxPages > 1_000)
      throw new TypeError("maxPages must be an integer from 1 to 1000");
    const signal = options.signal;
    if (signal?.aborted) throw aborted();
    const requestOptions: RequestOptions =
      signal === undefined ? {} : { signal };
    // The caller's objects can change while a page is yielded.
    const path = { ...parameters.path };
    const query = { ...parameters.query };
    let cursor = query.cursor ?? null;
    const seen = new Set<string>(cursor === null ? [] : [cursor]);
    for (let index = 0; index < maxPages; index += 1) {
      if (signal?.aborted) throw aborted();
      const page = await this.exportReviews(
        {
          ...parameters,
          path,
          query: { ...query, cursor },
        },
        requestOptions,
      );
      if (signal?.aborted) throw aborted();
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
    if (signal?.aborted) throw aborted();
    throw paginationLimit("the export continues past maxPages");
  }

  /** Reads coverage reports from disk and uploads them in one request. */
  async uploadCoverageFiles(
    parameters: UploadCoverageReportsParameters,
    upload: CoverageFilesUpload,
    options: RequestOptions = {},
  ): Promise<components["schemas"]["CoverageUploadResponse"]> {
    const signal = options.signal;
    if (signal?.aborted) throw aborted();
    let body: UploadCoverageReportsBody;
    try {
      body = await readCoverageFiles(upload);
    } catch (error) {
      if (signal?.aborted) throw aborted();
      throw error;
    }
    if (signal === undefined)
      return this.uploadCoverageReports(parameters, body);
    if (signal.aborted) throw aborted();
    return this.#transport.request(
      "POST",
      "/api/v1/organizations/{org_id}/repositories/{repo_id}/coverage-reports",
      parameters,
      undefined,
      body,
      undefined,
      undefined,
      undefined,
      signal,
    );
  }

  async *iterReviews(
    parameters: ListReviewsParameters,
    options: {
      maxPages?: number;
      maxItems?: number;
      signal?: AbortSignal;
    } = {},
  ): AsyncGenerator<components["schemas"]["ReviewSummary"]> {
    const maxPages = integerLimit(options.maxPages ?? 100, "maxPages");
    const maxItems = integerLimit(options.maxItems ?? 10_000, "maxItems");
    const signal = options.signal;
    if (signal?.aborted) throw aborted();
    const initialQuery = { ...parameters.query };
    const seen = new Set<string>();
    let count = 0;
    let cursor = initialQuery.cursor;
    for (let index = 0; index < maxPages; index += 1) {
      if (signal?.aborted) throw aborted();
      const query = {
        ...initialQuery,
        ...(cursor === undefined ? {} : { cursor }),
      };
      const page =
        signal === undefined
          ? await this.listReviews({ ...parameters, query })
          : await this.#transport.request<components["schemas"]["ReviewPage"]>(
              "GET",
              "/api/v1/organizations/{org_id}/reviews",
              { ...parameters, query },
              undefined,
              undefined,
              undefined,
              undefined,
              undefined,
              signal,
            );
      if (signal?.aborted) throw aborted();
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
        if (signal?.aborted) throw aborted();
        if (count >= maxItems)
          throw paginationLimit("the review collection exceeds maxItems");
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
      if (
        !page.next_cursor ||
        page.next_cursor === cursor ||
        seen.has(page.next_cursor)
      )
        throw protocol("the review collection has no advancing cursor");
      seen.add(page.next_cursor);
      cursor = page.next_cursor;
    }
    if (signal?.aborted) throw aborted();
    throw paginationLimit("the review collection exceeds maxPages");
  }

  async waitForReview(
    orgId: string,
    reviewId: string,
    options: WaitOptions = {},
  ): Promise<ReviewOutcome> {
    const timeout = options.timeoutMs ?? 20 * 60_000;
    if (!Number.isFinite(timeout) || timeout < 0)
      throw new TypeError("timeoutMs must be finite and nonnegative");
    const onPoll = options.onPoll;
    if (onPoll !== undefined && typeof onPoll !== "function")
      throw new TypeError("onPoll must be a function");
    const signal = options.signal;
    if (signal?.aborted) throw aborted();
    const deadline = performance.now() + timeout;
    const url = this.#transport.reviewUrl(orgId, reviewId);
    let review: Review | null = null;
    let interval = 5_000;
    for (;;) {
      if (signal?.aborted) throw aborted();
      if (performance.now() >= deadline)
        return outcome(
          "TIMED_OUT",
          url,
          review,
          "the review did not finish before timeoutMs",
        );
      try {
        review = await this.#transport.request<Review>(
          "GET",
          "/api/v1/organizations/{org_id}/reviews/{review_id}",
          { path: { org_id: orgId, review_id: reviewId } },
          deadline,
          undefined,
          undefined,
          undefined,
          undefined,
          signal,
        );
      } catch (error) {
        if (
          error instanceof ProoflineError &&
          error.type === "urn:proofline:sdk:aborted"
        )
          throw error;
        if (signal?.aborted) throw aborted();
        if (
          error instanceof ProoflineError &&
          error.type === "urn:proofline:sdk:timeout"
        )
          return outcome(
            "TIMED_OUT",
            url,
            review,
            "the review did not finish before timeoutMs",
          );
        if (
          error instanceof ProoflineError &&
          error.status === 0 &&
          performance.now() >= deadline
        )
          return outcome(
            "TIMED_OUT",
            url,
            review,
            "the review did not finish before timeoutMs",
          );
        throw error;
      }
      if (signal?.aborted) throw aborted();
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
      if (onPoll) {
        validatePollReview(review);
        const settled = await awaitPollCallback(
          onPoll,
          review,
          deadline,
          signal,
        );
        if (signal?.aborted) throw aborted();
        if (!settled)
          return outcome(
            "TIMED_OUT",
            url,
            review,
            "the review did not finish before timeoutMs",
          );
      }
      await sleep(
        Math.min(interval, Math.max(0, deadline - performance.now())),
        signal,
      );
      interval = Math.min(interval * 2, 60_000);
    }
  }
}

import { ProoflineError } from "./transport.js";

const MAX_TIMER_MS = 2_147_483_647;

// The polling loop validates review identity, state, and assessments separately.
function validatePollReview(review: Review): void {
  const actions = review.actions;
  if (
    !isObject(actions) ||
    typeof actions.promote_findings !== "boolean" ||
    typeof actions.publish !== "boolean" ||
    typeof actions.rerun !== "boolean" ||
    typeof actions.stop !== "boolean" ||
    typeof actions.validate_findings !== "boolean"
  )
    throw protocol("the review response has no valid action permissions");
  if (
    typeof review.created_at !== "string" ||
    !Array.isArray(review.environment_display_names) ||
    !review.environment_display_names.every(
      (name) => typeof name === "string",
    ) ||
    !Number.isSafeInteger(review.finding_count) ||
    review.finding_count < 0 ||
    typeof review.kind !== "string" ||
    typeof review.public_key !== "string" ||
    typeof review.publication !== "string" ||
    !Array.isArray(review.related_reviews) ||
    typeof review.stoppable !== "boolean" ||
    !Array.isArray(review.subjects) ||
    typeof review.trigger_origin !== "string"
  )
    throw protocol("the review response has no valid detail envelope");
}

async function awaitPollCallback(
  callback: (review: Review) => void | Promise<void>,
  review: Review,
  deadline: number,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) throw aborted();
  const initialRemaining = deadline - performance.now();
  if (initialRemaining <= 0) return false;
  const localSignal = signal ? AbortSignal.any([signal]) : undefined;
  let settled = false;
  const pending = Promise.resolve()
    .then(() => {
      if (settled || signal?.aborted || performance.now() >= deadline)
        return false;
      const snapshot = structuredClone(review);
      if (signal?.aborted) throw aborted();
      if (performance.now() >= deadline) return false;
      return Promise.resolve(callback(snapshot)).then(() => true);
    })
    .then(
      (completed) => {
        settled = true;
        if (signal?.aborted) throw aborted();
        return completed && performance.now() < deadline;
      },
      (error: unknown) => {
        if (signal?.aborted) throw aborted();
        if (settled || performance.now() >= deadline) return false;
        settled = true;
        throw error;
      },
    );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const bound = new Promise<boolean>((resolve, reject) => {
    onAbort = () => {
      settled = true;
      reject(aborted());
    };
    const schedule = () => {
      const remaining = deadline - performance.now();
      if (remaining <= 0) {
        settled = true;
        resolve(false);
        return;
      }
      timer = setTimeout(schedule, Math.min(remaining, MAX_TIMER_MS));
    };
    localSignal?.addEventListener("abort", onAbort, { once: true });
    schedule();
  });
  try {
    return await Promise.race([pending, bound]);
  } finally {
    settled = true;
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) localSignal?.removeEventListener("abort", onAbort);
  }
}

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

// A caller's bound, not a server fault: the collection continues past it.
function paginationLimit(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:pagination-limit", detail);
}

function integerLimit(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new TypeError(`${name} must be a positive integer`);
  return value;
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
  if (
    review &&
    !gaps.length &&
    ![
      "PENDING",
      "RUNNING",
      "COMPLETED",
      "FAILED",
      "STOPPED",
      "SUPERSEDED",
    ].includes(review.status)
  ) {
    gaps.push({
      assessmentId: "",
      status: review.status,
      incompletenessKind: null,
      reasonCodes: ["REVIEW_STATE_UNAVAILABLE"],
      releaseEvidenceGap: null,
      checks: [],
    });
  }
  return { status, reviewUrl, review, gaps, reason };
}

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
} from "./exports.js";

export type { ExportPage, ExportParameters } from "./exports.js";

import {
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

// The list operations whose pages carry `items` and a `next_cursor` that is null on the
// last page. A test keeps this set equal to the public contract.
const CURSOR_LISTS = [
  "listAgentVendorConnections",
  "listAutomaticFixRules",
  "listAzureMonitorIntakes",
  "listCloudMonitoringIntakes",
  "listCustomerMcpServers",
  "listEnterpriseOrganizations",
  "listEnterpriseRules",
  "listInheritedEnterpriseRules",
  "listLearnings",
  "listMySubscriptions",
  "listNotificationEmailDomains",
  "listOrganizationApiKeys",
  "listOrganizationConfigurationRepositories",
  "listOrganizationMembers",
  "listOrganizationRoles",
  "listOrganizationRules",
  "listPostgresCatalogBindings",
  "listRepositoryClusters",
  "listRepositoryConfigurationOverrides",
  "listScanTicketDestinations",
  "listScimTokens",
  "listServiceAccounts",
] as const satisfies readonly (keyof Operations)[];

export type CursorListOperation = (typeof CURSOR_LISTS)[number];

// The parameters every operation in K accepts. For one operation that is its own
// parameters; an operation of a union type can't take parameters only some members accept.
type CursorListParameters<K extends CursorListOperation> = (
  K extends unknown
    ? (parameters: Parameters<Operations[K]>[0]) => void
    : never
) extends (parameters: infer P) => void
  ? P
  : never;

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

  async exportReviews(parameters: ExportParameters): Promise<ExportPage> {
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

  /** Reads coverage reports from disk and uploads them in one request. */
  async uploadCoverageFiles(
    parameters: UploadCoverageReportsParameters,
    upload: CoverageFilesUpload,
  ): Promise<components["schemas"]["CoverageUploadResponse"]> {
    return this.uploadCoverageReports(
      parameters,
      await readCoverageFiles(upload),
    );
  }

  async *iterReviews(
    parameters: ListReviewsParameters,
    options: { maxPages?: number; maxItems?: number } = {},
  ): AsyncGenerator<components["schemas"]["ReviewSummary"]> {
    const maxPages = integerLimit(options.maxPages ?? 100, "maxPages");
    const maxItems = integerLimit(options.maxItems ?? 10_000, "maxItems");
    const initialQuery = { ...parameters.query };
    const seen = new Set<string>();
    let count = 0;
    let cursor = initialQuery.cursor;
    for (let index = 0; index < maxPages; index += 1) {
      const query = {
        ...initialQuery,
        ...(cursor === undefined ? {} : { cursor }),
      };
      const page = await this.listReviews({ ...parameters, query });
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
      if (
        !page.next_cursor ||
        page.next_cursor === cursor ||
        seen.has(page.next_cursor)
      )
        throw protocol("the review collection has no advancing cursor");
      seen.add(page.next_cursor);
      cursor = page.next_cursor;
    }
    throw paginationLimit(
      `Review pagination stopped at maxPages=${maxPages} with more pages remaining.`,
    );
  }

  /**
   * Follows `next_cursor` through a cursor-paged list operation, such as
   * `listOrganizationMembers` or `listLearnings`, and yields each item. Every page is sent
   * with the first call's path and query. A repeated or empty cursor raises
   * `urn:proofline:sdk:invalid-response` before its page's items are yielded; a cursor
   * left after `maxPages` (default 100) or more than `maxItems` items (default 10,000)
   * raises `urn:proofline:sdk:pagination-limit`.
   */
  async *iterItems<K extends CursorListOperation>(
    operation: K,
    parameters: CursorListParameters<K>,
    options: { maxPages?: number; maxItems?: number } = {},
  ): AsyncGenerator<Awaited<ReturnType<Operations[K]>>["items"][number]> {
    if (!(CURSOR_LISTS as readonly string[]).includes(operation))
      throw new TypeError(
        `${String(operation)} is not a cursor-paged list operation`,
      );
    const maxPages = integerLimit(options.maxPages ?? 100, "maxPages");
    const maxItems = integerLimit(options.maxItems ?? 10_000, "maxItems");
    const list = this[operation] as (parameters: unknown) => Promise<unknown>;
    // The caller's objects can change while an item is yielded.
    const initial = parameters as {
      path: Record<string, unknown>;
      query?: { cursor?: string | null };
    };
    const path = { ...initial.path };
    const query = { ...initial.query };
    let cursor = query.cursor ?? null;
    const seen = new Set<string>(cursor === null ? [] : [cursor]);
    let count = 0;
    for (let index = 0; index < maxPages; index += 1) {
      const page = await list.call(this, {
        ...initial,
        path,
        query: { ...query, cursor },
      });
      if (
        !isObject(page) ||
        !Array.isArray(page.items) ||
        (page.next_cursor !== undefined &&
          page.next_cursor !== null &&
          typeof page.next_cursor !== "string")
      )
        throw protocol("the list page has no typed collection metadata");
      // A page whose cursor can't advance is refused before any of its items is yielded.
      const next = (page.next_cursor ?? null) as string | null;
      if (next !== null && (!next || seen.has(next)))
        throw protocol("the collection has no advancing cursor");
      for (const item of page.items) {
        if (count >= maxItems)
          throw paginationLimit("the collection exceeds maxItems");
        count += 1;
        yield item;
      }
      if (next === null) return;
      seen.add(next);
      cursor = next;
    }
    throw paginationLimit("the collection exceeds maxPages");
  }

  async waitForReview(
    orgId: string,
    reviewId: string,
    options: WaitOptions = {},
  ): Promise<ReviewOutcome> {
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

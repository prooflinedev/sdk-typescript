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
  type UploadCoverageReportsParameters,
} from "./operations.js";
import {
  outcome,
  type Review,
  type ReviewOutcome,
  terminal,
  validateReview,
} from "./outcomes.js";
import type { components } from "./schema.js";
import {
  type ClientOptions,
  ProoflineError,
  sleep,
  Transport,
} from "./transport.js";

export type * from "./operations.js";
export type {
  Assessment,
  AssessmentGaps,
  Review,
  ReviewOutcome,
  ReviewStatus,
} from "./outcomes.js";
export {
  type ReviewSarifOptions,
  reviewSarif,
  type SarifEvidenceProperties,
  type SarifLevel,
  type SarifLocation,
  type SarifLocationStatus,
  type SarifLog,
  type SarifMessage,
  type SarifNotification,
  type SarifResult,
} from "./sarif.js";
export type { components, operations, paths } from "./schema.js";
export type {
  ClientOptions,
  ProblemFields,
  RunNowRefusal,
} from "./transport.js";
export { ProoflineError, SecretToken } from "./transport.js";

export interface WaitOptions {
  timeoutMs?: number;
}

export class ProoflineClient extends Operations {
  readonly #transport: Transport;
  readonly mcp: McpClient;
  readonly knowledge: KnowledgeClient;
  readonly fixes: FixesClient;

  constructor(options: ClientOptions = {}) {
    const transport = new Transport(options);
    super((method, path, parameters, body) =>
      transport.request(method, path, parameters, undefined, body),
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
    throw paginationLimit("the export continues past maxPages");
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
        !isPageObject(page) ||
        !Array.isArray(page.items) ||
        typeof page.truncated !== "boolean" ||
        (page.next_cursor !== undefined &&
          page.next_cursor !== null &&
          typeof page.next_cursor !== "string")
      )
        throw protocol("the review page has no typed collection metadata");
      for (const item of page.items) {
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
    const deadline = performance.now() + timeout;
    const url = this.#transport.reviewUrl(orgId, reviewId);
    let review: Review | null = null;
    let interval = 5_000;
    for (;;) {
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
        );
      } catch (error) {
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

function isPageObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

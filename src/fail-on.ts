import type { ReviewOutcome } from "./index.js";

/** The fail-on threshold, spelled as the CLI's `parse_threshold` accepts it. */
export type FailOnSeverity = "WARNING" | "SERIOUS";

export type FailOnVerdict =
  | "THRESHOLD_NOT_REACHED"
  | "THRESHOLD_REACHED"
  | "NOT_COMPLETE"
  | "UNMEASURED";

/**
 * How an outcome measures against a fail-on threshold, with the Proofline
 * CLI's exit code. `THRESHOLD_NOT_REACHED` (exit 0) says only that no finding
 * fail-on counts reached the threshold; it does not establish that the change
 * has no risk.
 */
export interface FailOnResult {
  /** The threshold measured. */
  severity: FailOnSeverity;
  verdict: FailOnVerdict;
  /** 0 not reached, 2 not complete, 3 reached, 4 unmeasured. */
  exitCode: 0 | 2 | 3 | 4;
  reason: string;
}

const REASONS = {
  THRESHOLD_REACHED:
    "the review has an open finding at or above the fail-on severity",
  THRESHOLD_NOT_REACHED:
    "the review completed and no finding that fail-on counts reached the fail-on severity",
  NOT_COMPLETE:
    "the review did not complete, so its findings are not its whole result",
  AUDIT:
    "a whole-repository review keeps its findings in its report, so fail-on does not measure it",
  NO_READ:
    "no read of the review answered before timeoutMs, so fail-on could not be measured",
  TIMED_OUT_READ:
    "the review had not finished when timeoutMs passed, so its findings are not its whole result",
  NO_COUNTS:
    "the completed review has no open_items counts, so fail-on could not be measured",
  UNREADABLE:
    "the review's findings could not be read, so fail-on could not be measured",
} as const;

const EXIT_CODES = {
  THRESHOLD_NOT_REACHED: 0,
  NOT_COMPLETE: 2,
  THRESHOLD_REACHED: 3,
  UNMEASURED: 4,
} as const satisfies Record<FailOnVerdict, FailOnResult["exitCode"]>;

type Fields = Record<string, unknown>;

function isObject(value: unknown): value is Fields {
  return typeof value === "object" && value !== null;
}

function result(
  severity: FailOnSeverity,
  verdict: FailOnVerdict,
  reason: keyof typeof REASONS,
): FailOnResult {
  return {
    severity,
    verdict,
    exitCode: EXIT_CODES[verdict],
    reason: REASONS[reason],
  };
}

/**
 * Measures a `waitForReview` outcome against a fail-on threshold as the
 * Proofline CLI's `--fail-on` does: completeness decides first, and only a
 * completed review is measured. A pull-request review is measured by the
 * server's `open_items` counts alone. Sends no request and does not change
 * `outcome`.
 */
export function evaluateFailOn(
  outcome: ReviewOutcome,
  severity: FailOnSeverity,
): FailOnResult {
  if (severity !== "WARNING" && severity !== "SERIOUS")
    throw new TypeError("failOn must be WARNING or SERIOUS");
  const value: unknown = outcome;
  if (!isObject(value) || typeof value.status !== "string")
    throw new TypeError("outcome must be a ReviewOutcome");
  const review = isObject(value.review) ? value.review : null;
  if (review && review.audit_mode !== undefined && review.audit_mode !== null)
    return result(severity, "NOT_COMPLETE", "AUDIT");
  if (value.status === "TIMED_OUT")
    return review
      ? result(severity, "NOT_COMPLETE", "TIMED_OUT_READ")
      : result(severity, "UNMEASURED", "NO_READ");
  if (value.status !== "COMPLETED")
    return result(severity, "NOT_COMPLETE", "NOT_COMPLETE");
  if (!review) return result(severity, "UNMEASURED", "UNREADABLE");
  if (review.kind === "PULL_REQUEST") {
    const counts = review.open_items;
    const count = isObject(counts)
      ? counts[severity === "WARNING" ? "open_findings" : "serious_findings"]
      : undefined;
    if (!Number.isSafeInteger(count) || (count as number) < 0)
      return result(severity, "UNMEASURED", "NO_COUNTS");
    return (count as number) > 0
      ? result(severity, "THRESHOLD_REACHED", "THRESHOLD_REACHED")
      : result(severity, "THRESHOLD_NOT_REACHED", "THRESHOLD_NOT_REACHED");
  }
  // Reviews of other kinds are measured by their unresolved findings (T-002).
  // Until then they are never reported as below the threshold.
  return result(severity, "UNMEASURED", "UNREADABLE");
}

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

/** Throws unless `severity` is exactly `"WARNING"` or `"SERIOUS"`. */
export function checkFailOnSeverity(
  severity: unknown,
): asserts severity is FailOnSeverity {
  if (severity !== "WARNING" && severity !== "SERIOUS")
    throw new TypeError("failOn must be WARNING or SERIOUS");
}

/**
 * Measures a `waitForReview` outcome against a fail-on threshold as the
 * Proofline CLI's `--fail-on` does: completeness decides first, and only a
 * completed review is measured. A pull-request review is measured by the
 * server's `open_items` counts alone; a review of any other kind by its own
 * findings whose `lifecycle_state` is not `RESOLVED`, which says only that the
 * reviewer no longer reports them. Sends no request and does not change
 * `outcome`.
 */
export function evaluateFailOn(
  outcome: ReviewOutcome,
  severity: FailOnSeverity,
): FailOnResult {
  checkFailOnSeverity(severity);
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
  // Other reviews have no finding decisions, so their unresolved findings
  // count (the CLI's `findings_reach`).
  const environment = environmentFindings(review);
  if (!environment) return result(severity, "UNMEASURED", "UNREADABLE");
  const counted = [...environment, ...codeFindings(review)];
  return counted.some(
    (finding) =>
      finding.lifecycle_state !== "RESOLVED" &&
      reaches(finding.severity, severity),
  )
    ? result(severity, "THRESHOLD_REACHED", "THRESHOLD_REACHED")
    : result(severity, "THRESHOLD_NOT_REACHED", "THRESHOLD_NOT_REACHED");
}

interface CountedFinding {
  severity: string;
  lifecycle_state: string;
}

const RANKS: Record<string, number> = {
  NOTE: 1,
  WARNING: 1,
  SERIOUS: 2,
  CRITICAL: 2,
};

/** The CLI's `Severity::reached_by`: an unknown severity reaches every threshold. */
function reaches(findingSeverity: string, threshold: FailOnSeverity): boolean {
  const rank = Object.hasOwn(RANKS, findingSeverity)
    ? RANKS[findingSeverity]
    : undefined;
  return rank === undefined || rank >= (RANKS[threshold] as number);
}

function isCountedFinding(value: unknown): value is CountedFinding {
  return (
    isObject(value) &&
    typeof value.severity === "string" &&
    typeof value.lifecycle_state === "string"
  );
}

/** Every environment finding, or null when any of them cannot be read. */
function environmentFindings(review: Fields): CountedFinding[] | null {
  if (!Array.isArray(review.assessments)) return null;
  const findings: CountedFinding[] = [];
  for (const assessment of review.assessments) {
    if (!isObject(assessment) || !Array.isArray(assessment.findings))
      return null;
    for (const finding of assessment.findings) {
      if (!isCountedFinding(finding)) return null;
      findings.push(finding);
    }
  }
  return findings;
}

const CODE_STATUSES = new Set([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "INCOMPLETE",
  "EXCLUDED",
]);
const WITHHELD_MARKER = "[withheld: environment value]";

function sameCommit(reviewSha: unknown, codeSha: string): boolean {
  if (typeof reviewSha !== "string") return true;
  const ascii = (text: string) =>
    text.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  return ascii(reviewSha) === ascii(codeSha);
}

/**
 * The code record's findings when it decodes and is of the reviewed commits,
 * as the CLI's `code_assessment`; otherwise none. Never unreadable: the CLI
 * ignores a code record it cannot decode.
 */
function codeFindings(review: Fields): CountedFinding[] {
  const code = review.code_assessment;
  if (
    !isObject(code) ||
    typeof code.id !== "string" ||
    typeof code.head_commit_sha !== "string" ||
    !code.head_commit_sha ||
    typeof code.base_commit_sha !== "string" ||
    !code.base_commit_sha ||
    typeof code.status !== "string" ||
    !CODE_STATUSES.has(code.status) ||
    !Array.isArray(code.findings)
  )
    return [];
  const findings: unknown[] = code.findings;
  if (
    !findings.every(
      (finding) =>
        isCountedFinding(finding) &&
        typeof (finding as unknown as Fields).risk_domain === "string",
    )
  )
    return [];
  const typed = findings as (CountedFinding & { risk_domain: string })[];
  if (
    !sameCommit(review.head_commit_sha, code.head_commit_sha) ||
    !sameCommit(review.base_commit_sha, code.base_commit_sha) ||
    typed.some((finding) => finding.risk_domain === WITHHELD_MARKER)
  )
    return [];
  return typed;
}

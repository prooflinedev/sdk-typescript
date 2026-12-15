import type { components } from "./schema.js";
import { ProoflineError } from "./transport.js";

type Finding = components["schemas"]["CustomerFinding"];
type ReviewDetail = components["schemas"]["CustomerReviewDetail"];

/** One finding occurrence and the assessment of its review that recorded it. */
export interface ReviewFinding {
  finding: Finding;
  /** The environment or code assessment that recorded the finding. */
  assessmentId: string;
  /** `ENVIRONMENT` for an environment assessment, `CODE` for the code assessment. */
  source: "ENVIRONMENT" | "CODE";
}

/** Every occurrence of one fingerprint in each review. */
export interface FindingMatch {
  fingerprint: string;
  base: ReviewFinding[];
  head: ReviewFinding[];
}

export interface FindingComparison {
  /** Head findings whose fingerprint the base review does not hold, in head order. */
  introduced: ReviewFinding[];
  /** Base findings whose fingerprint the head review does not hold, in base order. */
  resolved: ReviewFinding[];
  /** Fingerprints both reviews hold, in order of first occurrence in the head review. */
  persisting: FindingMatch[];
  /** Findings with no retained fingerprint, which no comparison can correlate. */
  unmatched: { base: ReviewFinding[]; head: ReviewFinding[] };
}

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function collect(
  findings: unknown,
  assessmentId: string,
  source: ReviewFinding["source"],
  into: ReviewFinding[],
): void {
  if (!Array.isArray(findings))
    throw protocol("an assessment has no finding collection");
  for (const finding of findings) {
    if (
      !isObject(finding) ||
      typeof finding.id !== "string" ||
      !finding.id ||
      (finding.finding_fingerprint !== undefined &&
        finding.finding_fingerprint !== null &&
        typeof finding.finding_fingerprint !== "string")
    )
      throw protocol("a finding has no valid identity or fingerprint");
    into.push({ finding: finding as Finding, assessmentId, source });
  }
}

/** Lists a review's findings: each environment assessment's, then the code assessment's. */
export function reviewFindings(review: ReviewDetail): ReviewFinding[] {
  const findings: ReviewFinding[] = [];
  for (const assessment of review.assessments)
    collect(assessment.findings, assessment.id, "ENVIRONMENT", findings);
  const code: unknown = review.code_assessment;
  if (code !== null && code !== undefined) {
    if (!isObject(code) || typeof code.id !== "string" || !code.id)
      throw protocol("the code assessment has no valid identity");
    collect(code.findings, code.id, "CODE", findings);
  }
  return findings;
}

function group(findings: ReviewFinding[]): {
  byFingerprint: Map<string, ReviewFinding[]>;
  unmatched: ReviewFinding[];
} {
  const byFingerprint = new Map<string, ReviewFinding[]>();
  const unmatched: ReviewFinding[] = [];
  for (const item of findings) {
    // The fingerprint is opaque: compare it exactly and never derive one.
    const fingerprint = item.finding.finding_fingerprint;
    if (!fingerprint) {
      unmatched.push(item);
      continue;
    }
    const occurrences = byFingerprint.get(fingerprint);
    if (occurrences) occurrences.push(item);
    else byFingerprint.set(fingerprint, [item]);
  }
  return { byFingerprint, unmatched };
}

/** Correlates two reviews' findings by their retained semantic fingerprint. */
export function compareFindings(
  base: ReviewDetail,
  head: ReviewDetail,
): FindingComparison {
  const baseFindings = reviewFindings(base);
  const headFindings = reviewFindings(head);
  const before = group(baseFindings);
  const after = group(headFindings);
  const persisting: FindingMatch[] = [];
  for (const [fingerprint, occurrences] of after.byFingerprint) {
    const earlier = before.byFingerprint.get(fingerprint);
    if (earlier)
      persisting.push({ fingerprint, base: earlier, head: occurrences });
  }
  const only = (items: ReviewFinding[], other: Map<string, ReviewFinding[]>) =>
    items.filter(
      (item) =>
        item.finding.finding_fingerprint &&
        !other.has(item.finding.finding_fingerprint),
    );
  const introduced = only(headFindings, before.byFingerprint);
  const resolved = only(baseFindings, after.byFingerprint);
  return {
    introduced,
    resolved,
    persisting,
    unmatched: { base: before.unmatched, head: after.unmatched },
  };
}

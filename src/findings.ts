import type { components } from "./schema.js";

type Finding = components["schemas"]["CustomerFinding"];
type ReviewAssessments = Pick<
  components["schemas"]["CustomerReviewDetail"],
  "code_assessment" | "assessments"
>;

export type FindingSource =
  | { kind: "code"; assessmentId: string }
  | {
      kind: "environment";
      assessmentId: string;
      environmentDisplayName: string;
    };

export interface ReviewFindingOccurrence {
  source: FindingSource;
  finding: Finding;
}

export interface ReviewFindingGroup {
  fingerprint: string | null;
  occurrences: ReviewFindingOccurrence[];
}

/**
 * Groups recorded finding occurrences by their supplied fingerprint. Occurrences
 * without a fingerprint each get their own group. Code findings are visited
 * first, followed by environments and findings in the order received.
 */
export function groupReviewFindings(
  review: ReviewAssessments,
): ReviewFindingGroup[] {
  const sources: { source: FindingSource; findings: Finding[] }[] = [];
  if (review.code_assessment) {
    sources.push({
      source: { kind: "code", assessmentId: review.code_assessment.id },
      findings: review.code_assessment.findings,
    });
  }
  for (const assessment of review.assessments) {
    sources.push({
      source: {
        kind: "environment",
        assessmentId: assessment.id,
        environmentDisplayName: assessment.environment_display_name,
      },
      findings: assessment.findings,
    });
  }

  const groups: ReviewFindingGroup[] = [];
  const byFingerprint = new Map<string, ReviewFindingGroup>();
  for (const { source, findings } of sources) {
    for (const finding of findings) {
      const occurrence = { source, finding };
      const fingerprint = finding.finding_fingerprint || null;
      const group =
        fingerprint === null ? undefined : byFingerprint.get(fingerprint);
      if (group) {
        group.occurrences.push(occurrence);
      } else {
        const firstOccurrence = { fingerprint, occurrences: [occurrence] };
        groups.push(firstOccurrence);
        if (fingerprint !== null)
          byFingerprint.set(fingerprint, firstOccurrence);
      }
    }
  }
  return groups;
}

export interface ReviewFindingSummary {
  /** Distinct findings: one per supplied fingerprint, one per unfingerprinted occurrence. */
  groups: number;
  /** Every recorded occurrence across the code and environment assessments. */
  occurrences: number;
  /** Groups counted once each, under the most severe severity among their occurrences. */
  bySeverity: Record<string, number>;
  /** Groups with at least one occurrence whose lifecycle state is not `RESOLVED`. */
  unresolved: number;
  /** Groups with at least one `SERIOUS` occurrence whose lifecycle state is not `RESOLVED`. */
  unresolvedSerious: number;
}

// Known severities rank above any unrecognized value the contract may add later.
const severityRank: Record<string, number> = { SERIOUS: 2, WARNING: 1 };

function rank(severity: string): number {
  return Object.hasOwn(severityRank, severity)
    ? (severityRank[severity] ?? 0)
    : 0;
}

/**
 * Counts a review's findings per group, as `groupReviewFindings` groups them,
 * so a CI step or dashboard can report or gate on them without a request.
 * A group counts as unresolved while any of its occurrences is not `RESOLVED`.
 * The counts describe recorded findings only; they are not a deployment decision.
 */
export function summarizeReviewFindings(
  review: ReviewAssessments,
): ReviewFindingSummary {
  const summary: ReviewFindingSummary = {
    groups: 0,
    occurrences: 0,
    bySeverity: {},
    unresolved: 0,
    unresolvedSerious: 0,
  };
  for (const { occurrences } of groupReviewFindings(review)) {
    summary.groups += 1;
    summary.occurrences += occurrences.length;
    let severity: string | undefined;
    let unresolved = false;
    let unresolvedSerious = false;
    for (const { finding } of occurrences) {
      if (severity === undefined || rank(finding.severity) > rank(severity))
        severity = finding.severity;
      if (finding.lifecycle_state !== "RESOLVED") {
        unresolved = true;
        if (finding.severity === "SERIOUS") unresolvedSerious = true;
      }
    }
    if (severity !== undefined) {
      const count = Object.hasOwn(summary.bySeverity, severity)
        ? (summary.bySeverity[severity] ?? 0)
        : 0;
      // Define, not assign, so a value such as `__proto__` stays an own count.
      Object.defineProperty(summary.bySeverity, severity, {
        value: count + 1,
        enumerable: true,
        configurable: true,
        writable: true,
      });
    }
    if (unresolved) summary.unresolved += 1;
    if (unresolvedSerious) summary.unresolvedSerious += 1;
  }
  return summary;
}

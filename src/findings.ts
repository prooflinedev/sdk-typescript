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

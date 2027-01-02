import type { components } from "./schema.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Assessment = components["schemas"]["CustomerAssessment"];

/**
 * A finding of one environment check. It has no severity, lifecycle or file
 * location.
 */
export type EnvironmentFinding =
  components["schemas"]["ReviewInvestigationFinding"];

const WITHHELD_MARKER = "[withheld: environment value]";

/** The gap of a checked environment with a finding nobody can read any more. */
export const FINDING_WITHHELD = "ENVIRONMENT_FINDING_WITHHELD";
export const FINDING_WITHHELD_REASON =
  "Proofline withholds the text of an environment finding because the evidence values it checks that text against are missing. It keeps them for 30 days. Request a new review to check the environment again.";

/** What the review's environment checks found. Absent when there are none. */
export function environmentFindings(review: Review): EnvironmentFinding[] {
  return Array.isArray(review.investigation_findings)
    ? review.investigation_findings
    : [];
}

/** Whether the findings of a response are absent or can all be shown. */
export function validEnvironmentFindings(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) &&
      value.every(
        (finding: unknown) =>
          finding !== null &&
          typeof finding === "object" &&
          ["assessment_id", "area", "title", "detail"].every(
            (field) =>
              typeof (finding as Record<string, unknown>)[field] === "string",
          ),
      ))
  );
}

/**
 * Whether a completed assessment stands without a check receipt. Since
 * 5 November 2026 an environment check records none and reads `NOT_ATTEMPTED`,
 * and the server answers in the review's coverage instead. Only `CHECKED`
 * replaces the receipt.
 */
export function checkedWithoutReceipt(
  review: Review,
  assessment: Assessment,
): boolean {
  const { checks } = assessment;
  return (
    review.environment_coverage === "CHECKED" &&
    assessment.status === "COMPLETED" &&
    checks?.receipt_recorded === false &&
    checks.status === "NOT_ATTEMPTED" &&
    Array.isArray(checks.families) &&
    checks.families.length === 0
  );
}

/** Whether a checked environment has a finding whose text is withheld whole. */
export function findingWithheld(
  review: Review,
  assessment: Assessment,
): boolean {
  return (
    checkedWithoutReceipt(review, assessment) &&
    environmentFindings(review).some(
      (finding) =>
        finding.assessment_id === assessment.id &&
        (finding.title === WITHHELD_MARKER ||
          finding.detail === WITHHELD_MARKER),
    )
  );
}

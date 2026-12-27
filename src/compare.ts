import { checkGap } from "./checks.js";
import { groupReviewFindings, type ReviewFindingGroup } from "./findings.js";
import type { Assessment, Review } from "./index.js";
import { requireUuid } from "./transport.js";

export interface ReviewFindingComparison {
  both: { before: ReviewFindingGroup; after: ReviewFindingGroup }[];
  beforeOnly: ReviewFindingGroup[];
  afterOnly: ReviewFindingGroup[];
  unmatchable: { before: ReviewFindingGroup[]; after: ReviewFindingGroup[] };
}

/**
 * Compares recorded groups from two completed runs of one pull or merge
 * request. A fingerprint seen on only one side says nothing about resolution.
 * Throws TypeError if the runs cannot be compared.
 */
export function compareReviewFindings(
  before: Review,
  after: Review,
): ReviewFindingComparison {
  const previous = scope(before, "before");
  const current = scope(after, "after");
  if (
    before.repository_id?.toLowerCase() !==
      after.repository_id?.toLowerCase() ||
    before.pull_request_number !== after.pull_request_number
  )
    throw new TypeError(
      "before and after must name the same repository and PR",
    );
  if (
    Boolean(before.code_assessment) !== Boolean(after.code_assessment) ||
    before.review_posture !== after.review_posture ||
    (previous.size > 0 &&
      Boolean(before.environments) !== Boolean(after.environments)) ||
    previous.size !== current.size ||
    [...previous].some(([key, domains]) => current.get(key) !== domains)
  )
    throw new TypeError("before and after have different assessment scopes");

  const result: ReviewFindingComparison = {
    both: [],
    beforeOnly: [],
    afterOnly: [],
    unmatchable: { before: [], after: [] },
  };
  const remaining = new Map<string, ReviewFindingGroup>();
  for (const group of groupReviewFindings(after)) {
    if (group.fingerprint === null) result.unmatchable.after.push(group);
    else remaining.set(group.fingerprint, group);
  }
  for (const group of groupReviewFindings(before)) {
    if (group.fingerprint === null) {
      result.unmatchable.before.push(group);
      continue;
    }
    const match = remaining.get(group.fingerprint);
    if (match) {
      result.both.push({ before: group, after: match });
      remaining.delete(group.fingerprint);
    } else {
      result.beforeOnly.push(group);
    }
  }
  result.afterOnly = Array.from(remaining.values());
  return result;
}

function scope(review: Review, side: string): Map<string, string> {
  requireUuid(review.repository_id, `${side}.repository_id`);
  if (
    review.kind !== "PULL_REQUEST" ||
    !Number.isSafeInteger(review.pull_request_number) ||
    (review.pull_request_number ?? 0) <= 0
  )
    throw new TypeError(`${side} must name a numbered pull or merge request`);
  if (review.status !== "COMPLETED" || review.incomplete_causes?.length)
    throw new TypeError(`${side} review is incomplete`);
  if (review.refresh && review.refresh.mode !== "FULL")
    throw new TypeError(`${side} review does not cover the full change`);
  if (
    !Array.isArray(review.assessments) ||
    review.assessment_count !== review.assessments.length
  )
    throw new TypeError(`${side} environment assessment count is inconsistent`);

  const code = review.code_assessment;
  if (!code && !review.assessments.length)
    throw new TypeError(`${side} has no assessments`);
  if (code) {
    requireComplete(code, `${side} code`);
    if (
      code.ceiling_stop ||
      !code.head_commit_sha ||
      !code.base_commit_sha ||
      (review.head_commit_sha != null &&
        review.head_commit_sha.toLowerCase() !==
          code.head_commit_sha.toLowerCase()) ||
      (review.base_commit_sha != null &&
        review.base_commit_sha.toLowerCase() !==
          code.base_commit_sha.toLowerCase())
    )
      throw new TypeError(`${side} code assessment does not cover this change`);
  }

  if (
    review.environment_coverage === "UNKNOWN" ||
    (review.assessment_count > 0 &&
      review.environment_coverage != null &&
      review.environment_coverage !== "CHECKED")
  )
    throw new TypeError(`${side} environment coverage is incomplete`);

  // Assessments expose names, while the optional environment list exposes
  // keys. Only join the two when a name identifies exactly one environment.
  const keys = new Map<string, string>();
  for (const env of review.environments ?? []) {
    if (
      env.state === "NOT_APPLICABLE" ||
      (env.state === "NOT_CHECKED" && env.reason === "NOT_COVERED")
    )
      continue;
    if (
      env.state !== "CHECKED" ||
      env.unqualified_completion ||
      !env.environment_external_key.trim() ||
      keys.has(env.environment_display_name)
    )
      throw new TypeError(
        `${side} environment coverage is incomplete or ambiguous`,
      );
    keys.set(env.environment_display_name, env.environment_external_key);
  }

  const domains = new Map<string, string>();
  const ids = new Set(code ? [code.id] : []);
  for (const assessment of review.assessments) {
    const name = assessment.environment_display_name;
    const key = review.environments ? keys.get(name) : name;
    if (!key?.trim() || domains.has(key) || ids.has(assessment.id))
      throw new TypeError(`${side} environment assessment is ambiguous`);
    ids.add(assessment.id);
    requireComplete(assessment, `${side} environment ${name}`);
    if (assessment.release_evidence_gap || unresolvedChecks(assessment))
      throw new TypeError(`${side} environment ${name} has unresolved checks`);
    const evaluated = assessment.domains.map(({ domain, status }) => [
      domain,
      status,
    ]);
    domains.set(key, JSON.stringify(evaluated.sort()));
  }
  if (review.environments && keys.size !== domains.size)
    throw new TypeError(`${side} is missing environment assessments`);
  return domains;
}

function requireComplete(
  assessment: Assessment | NonNullable<Review["code_assessment"]>,
  source: string,
): void {
  if (
    !assessment.id ||
    assessment.status !== "COMPLETED" ||
    assessment.incompleteness_kind ||
    assessment.reason_codes?.length ||
    !Array.isArray(assessment.findings) ||
    assessment.findings.some(
      (finding) => finding.risk_domain === "[withheld: environment value]",
    )
  )
    throw new TypeError(`${source} assessment is incomplete`);
}

function unresolvedChecks(assessment: Assessment): boolean {
  const { checks } = assessment;
  // The retired evaluator left receipts. Later assessments record none.
  if (checks?.receipt_recorded === false)
    return (
      checks.families.length !== 0 ||
      !["NOT_ATTEMPTED", "UNAVAILABLE", "READY"].includes(checks.status)
    );
  return !checks || checkGap(assessment);
}

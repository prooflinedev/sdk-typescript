import {
  type EnvironmentFinding,
  environmentFindings,
  FINDING_WITHHELD,
  findingWithheld,
} from "./environment-checks.js";
import {
  type FindingSource,
  groupReviewFindings,
  type ReviewFindingGroup,
} from "./findings.js";
import {
  blockStart,
  destination,
  escapeText,
  httpUrl,
  normalizeLine,
} from "./markdown.js";
import type { components } from "./schema.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Assessment = components["schemas"]["CustomerAssessment"];
type Finding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

export interface ReviewMarkdownOptions {
  /** Optional Proofline console URL to link from the summary header. */
  reviewUrl?: string;
  /** Maximum number of grouped findings to render (defaults to 50, range 1–500). */
  maxFindings?: number;
  /** Include remediation guidance when recorded on a finding (defaults to true). */
  includeRemediation?: boolean;
}

const SEVERITY_ORDER = ["CRITICAL", "SERIOUS", "WARNING", "NOTE"] as const;
const SEVERITY_RANK = new Map<string, number>(
  SEVERITY_ORDER.map((severity, index) => [severity, index]),
);
const CODE_REVIEWS = new Set(["PULL_REQUEST", "PATCH", "COMMIT", "FILES"]);
const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function codeSpan(raw: string): string {
  const normalized = normalizeLine(raw).trim();
  let longest = 0;
  for (const match of normalized.matchAll(/`+/gu)) {
    if (match[0].length > longest) longest = match[0].length;
  }
  const fence = "`".repeat(longest + 1);
  const needsPadding = normalized.startsWith("`") || normalized.endsWith("`");
  return needsPadding
    ? `${fence} ${normalized} ${fence}`
    : `${fence}${normalized}${fence}`;
}

function validateOptions(options: ReviewMarkdownOptions | undefined): {
  reviewUrl: string | null;
  maxFindings: number;
  includeRemediation: boolean;
} {
  if (options === undefined) {
    return { reviewUrl: null, maxFindings: 50, includeRemediation: true };
  }
  if (!isObject(options)) {
    throw new TypeError("options must be an object");
  }
  if (
    options.reviewUrl !== undefined &&
    typeof options.reviewUrl !== "string"
  ) {
    throw new TypeError("options.reviewUrl must be a string");
  }
  const rawMax = options.maxFindings ?? 50;
  if (
    typeof rawMax !== "number" ||
    !Number.isSafeInteger(rawMax) ||
    rawMax < 1 ||
    rawMax > 500
  ) {
    throw new TypeError("options.maxFindings must be an integer from 1 to 500");
  }
  const maxFindings = rawMax;
  const rawInclude = options.includeRemediation ?? true;
  if (typeof rawInclude !== "boolean") {
    throw new TypeError("options.includeRemediation must be a boolean");
  }
  const includeRemediation = rawInclude;
  return {
    reviewUrl:
      options.reviewUrl === undefined ? null : httpUrl(options.reviewUrl),
    maxFindings,
    includeRemediation,
  };
}

function severityRank(severity: unknown): number {
  if (typeof severity !== "string") return SEVERITY_ORDER.length;
  return SEVERITY_RANK.get(severity) ?? SEVERITY_ORDER.length;
}

interface FindingItem {
  group: ReviewFindingGroup;
  primary: Finding;
  severity: string;
  resolved: boolean;
}

function findingItem(group: ReviewFindingGroup): FindingItem[] {
  const open = group.occurrences.filter(
    ({ finding }) => finding.lifecycle_state !== "RESOLVED",
  );
  // A resolved occurrence never labels a finding that is open elsewhere.
  const shown = open.length > 0 ? open : group.occurrences;
  const primary = shown[0]?.finding;
  if (!primary) return [];
  let severity = primary.severity;
  for (const { finding } of shown) {
    if (severityRank(finding.severity) < severityRank(severity))
      severity = finding.severity;
  }
  return [{ group, primary, severity, resolved: open.length === 0 }];
}

function formatSource(source: FindingSource): string {
  return source.kind === "code"
    ? "Code"
    : escapeText(source.environmentDisplayName || source.assessmentId);
}

function isPositiveUint32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 0xffff_ffff
  );
}

function verifiedLocations(
  evidenceRefs: EvidenceRef[] | undefined,
  headSha: string | null,
): string[] {
  if (!Array.isArray(evidenceRefs) || headSha === null) return [];
  const headLower = headSha.toLowerCase();
  const seen = new Set<string>();
  const locations: string[] = [];
  for (const ref of evidenceRefs) {
    if (!isObject(ref)) continue;
    if (
      ref.kind !== "repository_file" ||
      ref.companion_repository != null ||
      ref.provenance_status !== "VERIFIED_REPOSITORY_READ" ||
      typeof ref.commit_sha !== "string" ||
      ref.commit_sha.toLowerCase() !== headLower ||
      typeof ref.repository_path !== "string" ||
      !ref.repository_path ||
      !isPositiveUint32(ref.start_line)
    ) {
      continue;
    }
    const endLine =
      ref.end_line === null || ref.end_line === undefined
        ? ref.start_line
        : ref.end_line;
    if (!isPositiveUint32(endLine) || endLine < ref.start_line) continue;
    const range =
      endLine === ref.start_line
        ? `${ref.start_line}`
        : `${ref.start_line}-${endLine}`;
    const label = `${escapeText(ref.repository_path)}:${range}`;
    if (!seen.has(label)) {
      seen.add(label);
      locations.push(label);
    }
  }
  return locations;
}

function changeLabel(review: Review, number: number): string {
  if (review.source_provider === "gitlab") return `**MR:** !${number}`;
  if (review.source_provider === "github") return `**PR:** #${number}`;
  return `**Change:** ${number}`;
}

function environmentLabel(review: Review): string {
  if (review.environment_coverage === "CHECKED") return "checked";
  return review.environment_coverage === "NOT_CHECKED"
    ? "not checked"
    : "unknown";
}

function assessmentName(assessment: Assessment): string {
  return escapeText(assessment.environment_display_name || assessment.id);
}

/** Checks a recorded receipt settled against the change, which are no gap. */
function blockedChecks(review: Review): string[] {
  const lines: string[] = [];
  for (const assessment of review.assessments as Assessment[]) {
    const checks = assessment.checks;
    if (!isObject(checks) || !checks.receipt_recorded) continue;
    const blocked = Array.isArray(checks.families)
      ? checks.families.filter(
          (check) => isObject(check) && check.outcome === "BLOCKED",
        )
      : [];
    if (checks.status !== "BLOCKED" && blocked.length === 0) continue;
    const names = blocked.map(
      (check) => `${escapeText(check.name)} (${codeSpan(check.lifecycle)})`,
    );
    lines.push(
      `${assessmentName(assessment)}: ${names.join(", ") || codeSpan(checks.status)}`,
    );
  }
  return lines;
}

function collectGaps(review: Review): string[] {
  const gaps: string[] = [];
  if (review.status !== "COMPLETED") {
    const causes = Array.isArray(review.incomplete_causes)
      ? review.incomplete_causes
      : [];
    const detail =
      causes.length > 0 ? ` (${causes.map(escapeText).join(", ")})` : "";
    gaps.push(`Review: ${codeSpan(review.status)}${detail}`);
  }
  const code = review.code_assessment;
  if (review.audit_mode) {
    gaps.push(
      "The findings of this whole-repository review are in its report, not in this summary.",
    );
  } else if (
    !code &&
    review.assessment_count === 0 &&
    review.assessments.length === 0
  ) {
    gaps.push("No code assessment or environment check was recorded.");
  } else if (!code && CODE_REVIEWS.has(review.kind)) {
    gaps.push("No code assessment was recorded.");
  }
  if (code) {
    const reasons = [...(code.reason_codes ?? [])];
    if (code.incompleteness_kind) reasons.push(code.incompleteness_kind);
    if (code.status !== "COMPLETED" || reasons.length > 0) {
      const detail =
        reasons.length > 0 ? ` (${reasons.map(escapeText).join(", ")})` : "";
      gaps.push(`Code assessment: **${escapeText(code.status)}**${detail}`);
    }
  }
  if (review.assessment_count !== review.assessments.length) {
    gaps.push(
      `Expected **${review.assessment_count}** environment assessment(s), received **${review.assessments.length}**.`,
    );
  }
  if (
    review.assessments.length > 0 &&
    review.environment_coverage !== "CHECKED"
  ) {
    gaps.push(`Environment coverage: **${environmentLabel(review)}**`);
  }
  for (const assessment of review.assessments as Assessment[]) {
    const reasons = [...(assessment.reason_codes ?? [])];
    if (assessment.incompleteness_kind)
      reasons.push(assessment.incompleteness_kind);
    if (assessment.release_evidence_gap)
      reasons.push(assessment.release_evidence_gap);
    const checks = assessment.checks;
    // Since 5 November 2026 an assessment records no check receipt. Its status
    // is then NOT_ATTEMPTED, and the environment coverage above says whether
    // the environments were checked.
    const noReceiptExpected =
      isObject(checks) &&
      checks.receipt_recorded === false &&
      checks.status === "NOT_ATTEMPTED";
    const hasCheckGap =
      !isObject(checks) ||
      !checks.receipt_recorded ||
      !COMPLETE_CHECKS.has(checks.status) ||
      !Array.isArray(checks.families) ||
      checks.families.some(
        (check) =>
          !isObject(check) ||
          !COMPLETE_CHECKS.has(check.outcome) ||
          !COMPLETE_LIFECYCLES.has(check.lifecycle),
      );
    if (hasCheckGap && !noReceiptExpected) {
      reasons.push(
        isObject(checks) && checks.receipt_recorded
          ? "CHECKS_UNRESOLVED"
          : "CHECK_RECEIPT_ABSENT",
      );
    }
    if (findingWithheld(review, assessment)) reasons.push(FINDING_WITHHELD);
    if (assessment.status !== "COMPLETED" || reasons.length > 0) {
      const detail =
        reasons.length > 0 ? ` (${reasons.map(escapeText).join(", ")})` : "";
      gaps.push(
        `${assessmentName(assessment)}: **${escapeText(assessment.status)}**${detail}`,
      );
    }
  }
  return gaps;
}

function findingSection(
  { group, primary, severity }: FindingItem,
  headSha: string | null,
  includeRemediation: boolean,
): string {
  const sources = new Set(
    group.occurrences.map(({ source }) => formatSource(source)),
  );
  const lines: string[] = [
    `#### ${codeSpan(severity)} · ${escapeText(primary.risk_domain)}`,
  ];
  const details: string[] = [`**Sources:** ${[...sources].join(", ")}`];
  if (typeof primary.lifecycle_state === "string" && primary.lifecycle_state) {
    details.push(`**Lifecycle:** ${codeSpan(primary.lifecycle_state)}`);
  }
  lines.push(details.join(" · "));

  const locations = verifiedLocations(primary.evidence_refs, headSha);
  if (locations.length > 0) {
    lines.push(`**Locations:** ${locations.join(", ")}`);
  }

  if (typeof primary.claim === "string" && primary.claim.trim() !== "") {
    lines.push(`**Claim:** ${blockStart(escapeText(primary.claim))}`);
  }
  if (typeof primary.impact === "string" && primary.impact.trim() !== "") {
    lines.push(`**Impact:** ${blockStart(escapeText(primary.impact))}`);
  }
  if (
    includeRemediation &&
    typeof primary.remediation === "string" &&
    primary.remediation.trim() !== ""
  ) {
    lines.push(
      `**Remediation:** ${blockStart(escapeText(primary.remediation))}`,
    );
  }
  return lines.join("\n\n");
}

function investigationSection(
  finding: EnvironmentFinding,
  environmentNames: Map<string, string>,
): string {
  const name =
    environmentNames.get(finding.assessment_id) ?? finding.assessment_id;
  return [
    `#### Environment · ${escapeText(finding.area)}`,
    `**Sources:** ${escapeText(name)}`,
    `**Claim:** ${blockStart(escapeText(finding.title))}`,
    `**Details:** ${blockStart(escapeText(finding.detail))}`,
  ].join("\n\n");
}

/**
 * Renders a Proofline review detail as deterministic, GitHub-flavored Markdown
 * suitable for a pull request comment, CI job summary, or chat notification.
 *
 * Findings are deduplicated with `groupReviewFindings`, sorted from highest
 * severity (`CRITICAL` → `SERIOUS` → `WARNING` → `NOTE`), and neutralised
 * against raw HTML, Markdown injection, `@mentions`, and autolinks. Findings of
 * environment investigations carry no severity and follow the open ones, and
 * resolved findings come last. A review that has not completed, environments
 * that were not checked, incomplete assessments, check gaps and blocked checks
 * are always disclosed explicitly.
 */
export function renderReviewMarkdown(
  review: Review,
  options?: ReviewMarkdownOptions,
): string {
  if (!isObject(review) || typeof review.id !== "string" || !review.id) {
    throw new TypeError("renderReviewMarkdown requires a valid review object");
  }
  if (
    typeof review.status !== "string" ||
    !review.status ||
    !Number.isSafeInteger(review.assessment_count) ||
    review.assessment_count < 0 ||
    !Array.isArray(review.assessments)
  ) {
    throw new TypeError(
      "review must include status, assessment_count, and assessments",
    );
  }
  const { reviewUrl, maxFindings, includeRemediation } =
    validateOptions(options);

  const blocks: string[] = [];
  const headSha =
    typeof review.head_commit_sha === "string" && review.head_commit_sha
      ? review.head_commit_sha
      : null;

  blocks.push("## Proofline Review");

  const metaParts: string[] = [`**Status:** ${codeSpan(review.status)}`];
  if (typeof review.repository_name === "string" && review.repository_name) {
    metaParts.push(`**Repo:** ${escapeText(review.repository_name)}`);
  }
  if (
    typeof review.pull_request_number === "number" &&
    Number.isSafeInteger(review.pull_request_number) &&
    review.pull_request_number > 0
  ) {
    metaParts.push(changeLabel(review, review.pull_request_number));
  }
  if (headSha !== null) {
    metaParts.push(`**Head:** ${codeSpan(headSha.slice(0, 12))}`);
  }
  metaParts.push(`**Environment:** ${environmentLabel(review)}`);
  if (reviewUrl !== null) {
    metaParts.push(`[View in Proofline](${destination(reviewUrl)})`);
  }
  blocks.push(metaParts.join(" · "));

  const gaps = collectGaps(review);
  if (gaps.length > 0) {
    blocks.push(
      `### Coverage gaps\n\n${gaps.map((gap) => `- ${gap}`).join("\n")}`,
    );
  }

  const blocked = blockedChecks(review);
  if (blocked.length > 0) {
    blocks.push(
      `### Blocked checks\n\n${blocked.map((line) => `- ${line}`).join("\n")}`,
    );
  }

  const groups = groupReviewFindings({
    code_assessment: review.code_assessment ?? null,
    assessments: review.assessments,
  })
    .flatMap(findingItem)
    .sort((a, b) => severityRank(a.severity) - severityRank(b.severity));

  const investigated = environmentFindings(review);
  const total = groups.length + investigated.length;

  if (total === 0 && review.finding_count > 0) {
    blocks.push(
      `The review counts ${review.finding_count} finding(s), but this response lists none.`,
    );
    return blocks.join("\n\n");
  }
  if (total === 0) {
    const causes: string[] = [];
    if (gaps.length > 0) causes.push("review coverage is incomplete");
    if (blocked.length > 0) causes.push("checks are blocked");
    blocks.push(
      causes.length === 0
        ? "No findings recorded."
        : `No findings recorded (${causes.join("; ")}).`,
    );
    return blocks.join("\n\n");
  }

  const counts = new Map<string, number>();
  for (const item of groups) {
    if (item.resolved) continue;
    counts.set(item.severity, (counts.get(item.severity) ?? 0) + 1);
  }
  const summaryParts = [...counts.entries()]
    .sort(([a], [b]) => severityRank(a) - severityRank(b))
    .map(([severity, count]) => `${count} ${escapeText(severity)}`);
  if (investigated.length > 0)
    summaryParts.push(`${investigated.length} environment`);
  const resolvedCount = groups.filter((item) => item.resolved).length;
  if (resolvedCount > 0) summaryParts.push(`${resolvedCount} resolved`);
  blocks.push(`### Findings (${total})\n\n${summaryParts.join(" · ")}`);

  const environmentNames = new Map<string, string>(
    review.assessments.map((assessment) => [
      assessment.id,
      assessment.environment_display_name || assessment.id,
    ]),
  );
  const section = (item: FindingItem) =>
    findingSection(item, headSha, includeRemediation);
  const visible = [
    ...groups.filter((item) => !item.resolved).map(section),
    ...investigated.map((finding) =>
      investigationSection(finding, environmentNames),
    ),
    ...groups.filter((item) => item.resolved).map(section),
  ].slice(0, maxFindings);
  blocks.push(...visible);

  const omitted = total - visible.length;
  if (omitted > 0) {
    blocks.push(
      reviewUrl === null
        ? `_${omitted} additional finding(s) omitted (maxFindings=${maxFindings})._`
        : `_${omitted} additional finding(s) omitted (maxFindings=${maxFindings}). [View all in Proofline](${destination(reviewUrl)})._`,
    );
  }

  return blocks.join("\n\n");
}

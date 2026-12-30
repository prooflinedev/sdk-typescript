import {
  type FindingSource,
  groupReviewFindings,
  type ReviewFindingGroup,
  type ReviewFindingOccurrence,
} from "./findings.js";
import type { components } from "./schema.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Finding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

export interface ReviewJunitOptions {
  /** Name reported for the generated `<testsuite>` (defaults to `proofline-review`). */
  suiteName?: string;
}

const SEVERITY_ORDER = ["CRITICAL", "SERIOUS", "WARNING", "NOTE"] as const;
const SEVERITY_RANK = new Map<string, number>(
  SEVERITY_ORDER.map((severity, index) => [severity, index]),
);
const UNKNOWN_SEVERITY_RANK = SEVERITY_ORDER.length;
const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);
const MAX_NAME_CODE_POINTS = 200;
const DEFAULT_SUITE_NAME = "proofline-review";

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isPositiveUint32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 0xffff_ffff
  );
}

/**
 * Replaces characters XML 1.0 cannot carry (and bidi or C1 controls) with
 * U+FFFD, and either collapses line breaks or keeps them as LF. Attributes are
 * always rendered single-line; element text keeps its line breaks.
 */
function plainText(raw: string, singleLine: boolean): string {
  let out = "";
  for (const char of raw) {
    const code = char.codePointAt(0);
    if (code === undefined) continue;
    if (code === 0x0a || code === 0x0d) {
      out += singleLine ? " " : "\n";
    } else if (code === 0x09) {
      out += " ";
    } else if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfffe ||
      code === 0xffff ||
      (code >= 0xd800 && code <= 0xdfff)
    ) {
      out += "\uFFFD";
    } else {
      out += char;
    }
  }
  return singleLine ? out.replace(/ +/gu, " ").trim() : out;
}

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/gu, (char) => XML_ESCAPES[char] ?? char);
}

function truncateCodePoints(text: string, limit: number): string {
  const chars = Array.from(text);
  if (chars.length <= limit) return text;
  return `${chars.slice(0, limit - 1).join("")}…`;
}

function validateOptions(options: ReviewJunitOptions | undefined): string {
  if (options === undefined) return DEFAULT_SUITE_NAME;
  if (!isObject(options)) {
    throw new TypeError("options must be an object");
  }
  const raw = options.suiteName ?? DEFAULT_SUITE_NAME;
  if (typeof raw !== "string" || plainText(raw, true).length === 0) {
    throw new TypeError("options.suiteName must be a non-empty string");
  }
  return raw;
}

function assertReview(review: Review): void {
  if (!isObject(review) || typeof review.id !== "string" || !review.id) {
    throw new TypeError("renderReviewJunit requires a valid review object");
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
  if (review.code_assessment !== null && review.code_assessment !== undefined) {
    if (!isObject(review.code_assessment)) {
      throw new TypeError("review.code_assessment must be an object or null");
    }
    if (!Array.isArray(review.code_assessment.findings)) {
      throw new TypeError("code_assessment must carry a findings array");
    }
  }
  for (const assessment of review.assessments) {
    if (!isObject(assessment) || !Array.isArray(assessment.findings)) {
      throw new TypeError("every assessment must carry a findings array");
    }
  }
}

function severityRank(severity: string): number {
  return SEVERITY_RANK.get(severity) ?? UNKNOWN_SEVERITY_RANK;
}

function groupSeverity(group: ReviewFindingGroup): string {
  let best = "UNKNOWN";
  let bestRank: number = UNKNOWN_SEVERITY_RANK;
  for (const { finding } of group.occurrences) {
    const severity =
      typeof finding?.severity === "string" ? finding.severity : "";
    if (SEVERITY_RANK.has(severity)) {
      const rank = severityRank(severity);
      if (rank < bestRank) {
        best = severity;
        bestRank = rank;
      }
    }
  }
  return best;
}

function sourceLabel(source: FindingSource): string {
  if (source.kind === "code") return "code";
  return plainText(source.environmentDisplayName || source.assessmentId, true);
}

function classnameFor(occurrence: ReviewFindingOccurrence | undefined): string {
  const source = occurrence?.source;
  if (!source) return "proofline";
  if (source.kind === "code") return "proofline.code";
  const label = plainText(
    source.environmentDisplayName || source.assessmentId,
    true,
  );
  return label ? `proofline.${label}` : "proofline.environment";
}

interface VerifiedLocation {
  path: string;
  line: number;
  endLine: number;
}

/**
 * The first citation a JUnit consumer can open: a repository file verified at
 * the review head commit, with a positive line region. Unverified, companion,
 * other-commit and malformed citations are left out of the attributes.
 */
function firstVerifiedLocation(
  finding: Finding | undefined,
  headSha: string | null,
): VerifiedLocation | null {
  if (!finding || headSha === null) return null;
  const refs: unknown = finding.evidence_refs;
  if (!Array.isArray(refs)) return null;
  const headLower = headSha.toLowerCase();
  for (const ref of refs as EvidenceRef[]) {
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
    return {
      path: ref.repository_path,
      line: ref.start_line,
      endLine,
    };
  }
  return null;
}

function completenessProblems(review: Review): string[] {
  const problems: string[] = [];
  const code = review.code_assessment;
  if (code) {
    const reasons = [...(code.reason_codes ?? [])];
    if (code.incompleteness_kind) reasons.push(code.incompleteness_kind);
    if (code.status !== "COMPLETED" || reasons.length > 0) {
      const detail =
        reasons.length > 0
          ? ` (${reasons.map((reason) => plainText(String(reason), true)).join(", ")})`
          : "";
      problems.push(
        `Code assessment: ${plainText(String(code.status), true)}${detail}`,
      );
    }
  }
  if (review.assessment_count !== review.assessments.length) {
    problems.push(
      `Expected ${review.assessment_count} environment assessment(s), received ${review.assessments.length}.`,
    );
  }
  for (const assessment of review.assessments) {
    const reasons = [...(assessment.reason_codes ?? [])];
    if (assessment.incompleteness_kind)
      reasons.push(assessment.incompleteness_kind);
    if (assessment.release_evidence_gap)
      reasons.push(assessment.release_evidence_gap);
    const checks = assessment.checks;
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
    if (hasCheckGap) {
      reasons.push(
        isObject(checks) && checks.receipt_recorded
          ? "CHECKS_UNRESOLVED"
          : "CHECK_RECEIPT_ABSENT",
      );
    }
    if (assessment.status !== "COMPLETED" || reasons.length > 0) {
      const name = plainText(
        assessment.environment_display_name || assessment.id,
        true,
      );
      const detail =
        reasons.length > 0
          ? ` (${reasons.map((reason) => plainText(String(reason), true)).join(", ")})`
          : "";
      problems.push(
        `${name}: ${plainText(String(assessment.status), true)}${detail}`,
      );
    }
  }
  return problems;
}

function testcaseName(group: ReviewFindingGroup): string {
  const finding = group.occurrences[0]?.finding;
  const claim =
    typeof finding?.claim === "string" ? plainText(finding.claim, true) : "";
  const fallbackId =
    typeof finding?.id === "string" && finding.id ? finding.id : null;
  const base = claim || (fallbackId ? `Finding ${fallbackId}` : "Finding");
  return truncateCodePoints(base, MAX_NAME_CODE_POINTS);
}

function failureBody(
  group: ReviewFindingGroup,
  severity: string,
  headSha: string | null,
): string {
  const primary = group.occurrences[0]?.finding;
  const lines: string[] = [`Severity: ${severity}`];
  if (typeof primary?.risk_domain === "string" && primary.risk_domain) {
    lines.push(`Domain: ${plainText(primary.risk_domain, true)}`);
  }
  const sources = [
    ...new Set(group.occurrences.map(({ source }) => sourceLabel(source))),
  ];
  lines.push(`Sources: ${sources.join(", ")}`);
  if (group.occurrences.length > 1) {
    lines.push(`Occurrences: ${group.occurrences.length}`);
  }
  const location = firstVerifiedLocation(primary, headSha);
  if (location) {
    const range =
      location.endLine === location.line
        ? `${location.line}`
        : `${location.line}-${location.endLine}`;
    lines.push(`Location: ${plainText(location.path, true)}:${range}`);
  }
  if (typeof primary?.impact === "string" && primary.impact.trim()) {
    lines.push(`Impact: ${plainText(primary.impact, false)}`);
  }
  if (typeof primary?.remediation === "string" && primary.remediation.trim()) {
    lines.push(`Remediation: ${plainText(primary.remediation, false)}`);
  }
  const ids = [
    ...new Set(
      group.occurrences
        .map(({ finding }) => finding?.id)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ];
  if (ids.length > 0) {
    lines.push(`Finding IDs: ${ids.join(", ")}`);
  }
  if (
    typeof primary?.finding_fingerprint === "string" &&
    primary.finding_fingerprint
  ) {
    lines.push(`Fingerprint: ${plainText(primary.finding_fingerprint, true)}`);
  }
  return lines.join("\n");
}

function findingTestcaseXml(
  group: ReviewFindingGroup,
  severity: string,
  headSha: string | null,
): string {
  const name = testcaseName(group);
  const classname = classnameFor(group.occurrences[0]);
  const location = firstVerifiedLocation(
    group.occurrences[0]?.finding,
    headSha,
  );
  const attributes = [
    `classname="${escapeXml(classname)}"`,
    `name="${escapeXml(name)}"`,
    ...(location
      ? [
          `file="${escapeXml(plainText(location.path, true))}"`,
          `line="${location.line}"`,
        ]
      : []),
  ].join(" ");
  const body = escapeXml(
    plainText(failureBody(group, severity, headSha), false),
  );
  return [
    `    <testcase ${attributes}>`,
    `      <failure type="${escapeXml(severity)}" message="${escapeXml(name)}">${body}</failure>`,
    "    </testcase>",
  ].join("\n");
}

function completenessTestcaseXml(problems: string[]): string {
  if (problems.length === 0) {
    return '    <testcase classname="proofline" name="review completeness" />';
  }
  const message = `Review incomplete: ${problems.length} completeness problem(s)`;
  const body = escapeXml(
    plainText(problems.map((problem) => `- ${problem}`).join("\n"), false),
  );
  return [
    '    <testcase classname="proofline" name="review completeness">',
    `      <failure type="INCOMPLETE_REVIEW" message="${escapeXml(message)}">${body}</failure>`,
    "    </testcase>",
  ].join("\n");
}

/**
 * Projects a retained pull-request review into a deterministic JUnit XML report
 * for CI test reporters (`artifacts:reports:junit`, Jenkins, Buildkite).
 *
 * Each finding group from `groupReviewFindings` becomes one failing
 * `<testcase>`, ordered by severity (`CRITICAL` → `SERIOUS` → `WARNING` →
 * `NOTE`). A `file` and `line` attribute appear only for a repository citation
 * verified at the review head commit. One extra `review completeness` testcase
 * fails when the review, a code assessment, an environment assessment or its
 * recorded checks are incomplete, so an incomplete review never reads as a
 * passing gate. Output carries no timestamps and never mutates its inputs.
 */
export function renderReviewJunit(
  review: Review,
  options?: ReviewJunitOptions,
): string {
  assertReview(review);
  const suiteName = validateOptions(options);
  const headSha =
    typeof review.head_commit_sha === "string" && review.head_commit_sha
      ? review.head_commit_sha
      : null;

  const groups = groupReviewFindings(review)
    .map((group, index) => ({
      group,
      index,
      severity: groupSeverity(group),
    }))
    .sort(
      (left, right) =>
        severityRank(left.severity) - severityRank(right.severity) ||
        left.index - right.index,
    )
    .map(({ group, severity }) => ({ group, severity }));

  const problems = completenessProblems(review);
  const testcases = [
    completenessTestcaseXml(problems),
    ...groups.map(({ group, severity }) =>
      findingTestcaseXml(group, severity, headSha),
    ),
  ];
  const tests = groups.length + 1;
  const failures = groups.length + (problems.length > 0 ? 1 : 0);

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuites name="proofline" tests="${tests}" failures="${failures}" errors="0" skipped="0" time="0">`,
    `  <testsuite name="${escapeXml(plainText(suiteName, true))}" tests="${tests}" failures="${failures}" errors="0" skipped="0" time="0">`,
    ...testcases,
    "  </testsuite>",
    "</testsuites>",
    "",
  ].join("\n");
}

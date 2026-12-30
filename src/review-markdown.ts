import {
  type FindingSource,
  groupReviewFindings,
  type ReviewFindingGroup,
} from "./findings.js";
import type { components } from "./schema.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Assessment = components["schemas"]["CustomerAssessment"];
type CodeAssessment = components["schemas"]["CustomerCodeAssessment"];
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
const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);

const MARKDOWN_ESCAPES: Record<string, string> = {
  "\\": "\\\\",
  "`": "\\`",
  "*": "\\*",
  _: "\\_",
  "[": "\\[",
  "]": "\\]",
  "#": "\\#",
  "~": "\\~",
  "|": "\\|",
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "@": "&#64;",
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeLine(raw: string): string {
  let out = "";
  for (const char of raw) {
    const code = char.codePointAt(0);
    if (code === undefined) continue;
    if (code === 0x0a || code === 0x0d || code === 0x09) {
      out += " ";
    } else if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      out += "\uFFFD";
    } else {
      out += char;
    }
  }
  return out.replace(/ +/gu, " ").trim();
}

function escapeText(raw: string): string {
  let out = "";
  for (const char of normalizeLine(raw)) {
    out += MARKDOWN_ESCAPES[char] ?? char;
  }
  return out
    .replace(/\b(https?):\/\//gi, "$1&#58;//")
    .replace(/\bwww\./gi, "www&#46;");
}

function codeSpan(raw: string): string {
  const normalized = normalizeLine(raw);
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

function blockStart(text: string): string {
  return text
    .replace(/^([-+])/, "\\$1")
    .replace(/^(\d{1,9})([.)])(\s|$)/, "$1\\$2$3");
}

function httpUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function destination(url: string): string {
  return url
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E");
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

function groupSeverity(group: ReviewFindingGroup): string {
  let best = group.occurrences[0]?.finding.severity ?? "NOTE";
  for (const { finding } of group.occurrences.slice(1)) {
    if (severityRank(finding.severity) < severityRank(best)) {
      best = finding.severity;
    }
  }
  return best;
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

function optionalTexts(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) &&
      value.every((item: unknown) => typeof item === "string"))
  );
}

function optionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

// Every field the renderer prints without a type check has to be a string
// before it reaches the escaping helpers, which iterate their argument.
function malformedFindings(findings: unknown[]): boolean {
  return findings.some(
    (finding) =>
      !isObject(finding) ||
      typeof finding.risk_domain !== "string" ||
      finding.risk_domain.trim() === "" ||
      typeof finding.severity !== "string" ||
      finding.severity.trim() === "",
  );
}

/**
 * Refuses a review document the renderer cannot describe, with the same
 * contract `renderReviewSarif` applies to the same document. A field the
 * renderer prints unguarded must be a string, so a malformed response is
 * refused here rather than failing later inside an escaping helper.
 */
function validateDocument(review: Review): void {
  const id = normalizeLine(review.id);
  if (typeof review.status !== "string" || review.status.trim() === "")
    throw new TypeError(`review ${id} does not record a status`);
  for (const assessment of review.assessments) {
    if (
      !isObject(assessment) ||
      typeof assessment.id !== "string" ||
      typeof assessment.status !== "string" ||
      !Array.isArray(assessment.findings) ||
      !optionalString(assessment.environment_display_name) ||
      !optionalTexts(assessment.reason_codes) ||
      !optionalString(assessment.incompleteness_kind) ||
      !optionalString(assessment.release_evidence_gap)
    )
      throw new TypeError(
        `review ${id} contains a malformed assessment; Markdown export refused`,
      );
    if (malformedFindings(assessment.findings))
      throw new TypeError(
        `review ${id} contains a malformed finding; Markdown export refused`,
      );
  }
}

/**
 * The code lane a review records, or null when the recorded one cannot be
 * described. A malformed code assessment is disclosed as unavailable, as
 * `renderReviewSarif` does, rather than refused: the environment assessments
 * are what a report is built on, and a missing code lane is a coverage gap.
 */
function usableCodeAssessment(review: Review): CodeAssessment | null {
  const code = review.code_assessment;
  if (
    !isObject(code) ||
    typeof code.status !== "string" ||
    !Array.isArray(code.findings) ||
    malformedFindings(code.findings) ||
    !optionalTexts(code.reason_codes) ||
    !optionalString(code.incompleteness_kind)
  )
    return null;
  return code;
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

function collectGaps(
  review: Review,
  code: CodeAssessment | null,
  codeUnavailable: boolean,
): string[] {
  const gaps: string[] = [];
  if (codeUnavailable) {
    gaps.push("Code assessment: **UNAVAILABLE** (CODE_ASSESSMENT_UNAVAILABLE)");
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
  for (const assessment of review.assessments as Assessment[]) {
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
      const name = escapeText(
        assessment.environment_display_name || assessment.id,
      );
      const detail =
        reasons.length > 0 ? ` (${reasons.map(escapeText).join(", ")})` : "";
      gaps.push(`${name}: **${escapeText(assessment.status)}**${detail}`);
    }
  }
  return gaps;
}

/**
 * Renders a Proofline review detail as deterministic, GitHub-flavored Markdown
 * suitable for a pull request comment, CI job summary, or chat notification.
 *
 * Findings are deduplicated with `groupReviewFindings`, sorted from highest
 * severity (`CRITICAL` → `SERIOUS` → `WARNING` → `NOTE`), and neutralised
 * against raw HTML, Markdown injection, `@mentions`, and autolinks. Incomplete
 * assessments and check gaps are always disclosed explicitly.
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
  validateDocument(review);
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
    metaParts.push(`**PR:** #${review.pull_request_number}`);
  }
  if (headSha !== null) {
    metaParts.push(`**Head:** ${codeSpan(headSha.slice(0, 12))}`);
  }
  if (reviewUrl !== null) {
    metaParts.push(`[View in Proofline](${destination(reviewUrl)})`);
  }
  blocks.push(metaParts.join(" · "));

  const code = usableCodeAssessment(review);
  // A review with no environment assessments records no result without the
  // code lane either, as `renderReviewSarif` and `waitForReview` both report.
  const codeUnavailable =
    code === null &&
    (review.code_assessment != null ||
      (review.assessment_count === 0 && review.assessments.length === 0));
  const gaps = collectGaps(review, code, codeUnavailable);
  if (gaps.length > 0) {
    blocks.push(
      `### Coverage gaps\n\n${gaps.map((gap) => `- ${gap}`).join("\n")}`,
    );
  }

  const groups = groupReviewFindings({
    code_assessment: code,
    assessments: review.assessments,
  }).map((group, index) => ({
    group,
    severity: groupSeverity(group),
    index,
  }));

  groups.sort((a, b) => {
    const rankDiff = severityRank(a.severity) - severityRank(b.severity);
    return rankDiff !== 0 ? rankDiff : a.index - b.index;
  });

  if (groups.length === 0) {
    blocks.push(
      gaps.length === 0
        ? "No findings recorded."
        : "No findings recorded (review coverage is incomplete).",
    );
    return blocks.join("\n\n");
  }

  const counts = new Map<string, number>();
  for (const item of groups) {
    counts.set(item.severity, (counts.get(item.severity) ?? 0) + 1);
  }
  const summaryParts = [...counts.entries()]
    .sort(([a], [b]) => severityRank(a) - severityRank(b))
    .map(([severity, count]) => `${count} ${escapeText(severity)}`);
  blocks.push(`### Findings (${groups.length})\n\n${summaryParts.join(" · ")}`);

  const visible = groups.slice(0, maxFindings);
  for (const { group, severity } of visible) {
    const first = group.occurrences[0];
    if (!first) continue;
    const primary: Finding = first.finding;
    const sources: string[] = [];
    const seenSources = new Set<string>();
    for (const occurrence of group.occurrences) {
      const label = formatSource(occurrence.source);
      if (!seenSources.has(label)) {
        seenSources.add(label);
        sources.push(label);
      }
    }

    const lines: string[] = [
      `#### ${codeSpan(severity)} · ${escapeText(primary.risk_domain)}`,
    ];
    const details: string[] = [`**Sources:** ${sources.join(", ")}`];
    if (
      typeof primary.lifecycle_state === "string" &&
      primary.lifecycle_state
    ) {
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

    blocks.push(lines.join("\n\n"));
  }

  if (groups.length > visible.length) {
    const omitted = groups.length - visible.length;
    blocks.push(
      reviewUrl === null
        ? `_${omitted} additional finding(s) omitted (maxFindings=${maxFindings})._`
        : `_${omitted} additional finding(s) omitted (maxFindings=${maxFindings}). [View all in Proofline](${destination(reviewUrl)})._`,
    );
  }

  return blocks.join("\n\n");
}

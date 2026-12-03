import type { Review, ReviewOutcome } from "./index.js";
import type { components } from "./schema.js";

export type CustomerFinding = components["schemas"]["CustomerFinding"];
export type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

export interface ExtractedFinding {
  id: string;
  severity: string;
  riskDomain: string;
  claim: string;
  impact: string;
  remediation: string | null;
  lane: string;
  location: {
    path: string;
    startLine: number;
    endLine: number;
  } | null;
  lifecycleState: string;
  raw: CustomerFinding;
}

export interface AnnotationOptions {
  /**
   * The expected head commit SHA (40 or 64 hex characters).
   * When omitted, defaults to review.head_commit_sha.
   */
  headCommitSha?: string;
  /**
   * Only emit annotations for unresolved findings (lifecycleState !== "RESOLVED").
   * Defaults to true.
   */
  unresolvedOnly?: boolean;
}

const BIDI_REGEX = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;

/**
 * Replaces non-printable control characters and Unicode bidirectional controls
 * with U+FFFD, preserving newlines and tabs. Matches Proofline CLI terminal sanitization.
 */
export function sanitizeTerminal(text: string): string {
  let result = "";
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    const ch = text[i] ?? "";
    if (ch === "\n" || ch === "\t") {
      result += ch;
    } else if (
      (code >= 0 && code <= 31) ||
      (code >= 127 && code <= 159) ||
      BIDI_REGEX.test(ch)
    ) {
      result += "\uFFFD";
    } else {
      result += ch;
    }
  }
  return result;
}

/**
 * Escapes workflow command data according to GitHub Actions runner protocol.
 * Replaces `%` with `%25`, `\n` with `%0A`, and replaces `\r` and control
 * characters with U+FFFD to eliminate command injection.
 */
export function escapeData(value: string): string {
  return sanitizeTerminal(value).replace(/%/g, "%25").replace(/\n/g, "%0A");
}

/**
 * Escapes workflow command property values, where `:` and `,` also delimit.
 */
export function escapeProperty(value: string): string {
  return escapeData(value).replace(/:/g, "%3A").replace(/,/g, "%2C");
}

function isValidPath(path: string): boolean {
  if (typeof path !== "string" || path.length === 0) return false;
  const parts = path.split("/");
  for (const part of parts) {
    if (part === "" || part === "." || part === "..") return false;
  }
  for (let i = 0; i < path.length; i += 1) {
    const code = path.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) return false;
    const ch = path[i];
    if (ch === "\\" || ch === ":") return false;
  }
  if (BIDI_REGEX.test(path)) return false;
  return true;
}

function resolveEvidenceLocation(
  finding: CustomerFinding,
  headCommitSha?: string,
): { path: string; startLine: number; endLine: number } | null {
  if (!Array.isArray(finding.evidence_refs)) return null;

  for (const ref of finding.evidence_refs) {
    if (!ref || typeof ref !== "object") continue;
    if (ref.kind === "companion_repository_file" || ref.companion_repository) {
      continue;
    }
    if (ref.kind !== "repository_file") continue;
    if (ref.provenance_status !== "VERIFIED_REPOSITORY_READ") continue;

    const commit = ref.commit_sha;
    if (typeof commit !== "string") continue;
    if (commit.length !== 40 && commit.length !== 64) continue;
    if (!/^[0-9a-fA-F]+$/.test(commit)) continue;

    if (headCommitSha && commit.toLowerCase() !== headCommitSha.toLowerCase()) {
      continue;
    }

    const path = ref.repository_path;
    if (!path || !isValidPath(path)) continue;

    const start = ref.start_line;
    if (
      typeof start !== "number" ||
      !Number.isSafeInteger(start) ||
      start <= 0
    ) {
      continue;
    }

    const end =
      typeof ref.end_line === "number" && Number.isSafeInteger(ref.end_line)
        ? ref.end_line
        : start;

    if (end < start) continue;

    return { path, startLine: start, endLine: end };
  }

  return null;
}

function severityRank(severity: string): number {
  if (severity === "SERIOUS") return 0;
  if (severity === "WARNING") return 1;
  return 2;
}

/**
 * Extracts and deduplicates all findings from a review across code_assessment
 * and environment assessments, sorted with SERIOUS first.
 */
export function extractFindings(
  review: Review,
  options: AnnotationOptions = {},
): ExtractedFinding[] {
  const head = options.headCommitSha ?? review.head_commit_sha ?? undefined;
  const unresolvedOnly = options.unresolvedOnly ?? true;
  const results: ExtractedFinding[] = [];
  const seenIds = new Set<string>();

  function collect(raw: CustomerFinding, lane: string) {
    if (!raw || typeof raw !== "object" || typeof raw.id !== "string") return;
    if (seenIds.has(raw.id)) return;
    if (unresolvedOnly && raw.lifecycle_state === "RESOLVED") return;

    seenIds.add(raw.id);
    const loc = resolveEvidenceLocation(raw, head);

    results.push({
      id: raw.id,
      severity: typeof raw.severity === "string" ? raw.severity : "UNKNOWN",
      riskDomain:
        typeof raw.risk_domain === "string" ? raw.risk_domain : "unknown",
      claim: typeof raw.claim === "string" ? raw.claim : "",
      impact: typeof raw.impact === "string" ? raw.impact : "",
      remediation: typeof raw.remediation === "string" ? raw.remediation : null,
      lane,
      location: loc,
      lifecycleState:
        typeof raw.lifecycle_state === "string" ? raw.lifecycle_state : "",
      raw,
    });
  }

  if (
    review.code_assessment &&
    Array.isArray(review.code_assessment.findings)
  ) {
    for (const f of review.code_assessment.findings) {
      collect(f, "code");
    }
  }

  if (Array.isArray(review.assessments)) {
    for (const assessment of review.assessments) {
      if (Array.isArray(assessment.findings)) {
        const lane = assessment.environment_display_name || "environment";
        for (const f of assessment.findings) {
          collect(f, lane);
        }
      }
    }
  }

  results.sort((a, b) => severityRank(a.severity) - severityRank(b.severity));
  return results;
}

/**
 * Formats findings as GitHub Actions workflow commands (::error, ::warning, ::notice).
 * When placed in CI logs, the GitHub runner projects each finding directly onto
 * the pull request diff at verified lines.
 */
export function formatWorkflowAnnotations(
  review: Review,
  options: AnnotationOptions = {},
): string[] {
  const findings = extractFindings(review, options);
  const annotations: string[] = [];

  for (const finding of findings) {
    const command =
      finding.severity === "SERIOUS"
        ? "error"
        : finding.severity === "WARNING"
          ? "warning"
          : "notice";

    const properties: string[] = [];
    if (finding.location) {
      properties.push(`file=${escapeProperty(finding.location.path)}`);
      properties.push(`line=${finding.location.startLine}`);
      properties.push(`endLine=${finding.location.endLine}`);
    }

    const title = `Proofline ${finding.lane}: ${finding.riskDomain}`;
    properties.push(`title=${escapeProperty(title)}`);

    const message = finding.impact
      ? `${finding.claim}\n\n${finding.impact}`
      : finding.claim;

    const propString = properties.length > 0 ? ` ${properties.join(",")}` : "";
    annotations.push(`::${command}${propString}::${escapeData(message)}`);
  }

  return annotations;
}

/**
 * Writes formatted workflow annotations to an output stream (defaults to process.stdout).
 */
export function writeWorkflowAnnotations(
  review: Review,
  stream: { write(text: string): void } = process.stdout,
  options: AnnotationOptions = {},
): void {
  const annotations = formatWorkflowAnnotations(review, options);
  for (const line of annotations) {
    stream.write(`${line}\n`);
  }
}

/**
 * Renders a structured Markdown summary of a review outcome suitable for
 * appending to GITHUB_STEP_SUMMARY in GitHub Actions.
 */
export function renderJobSummary(outcome: ReviewOutcome): string {
  const lines: string[] = [];

  let statusBadge = "⚪ Unknown";
  if (outcome.status === "COMPLETED") statusBadge = "✅ Completed";
  else if (outcome.status === "INCOMPLETE") statusBadge = "⚠️ Incomplete";
  else if (outcome.status === "FAILED") statusBadge = "❌ Failed";
  else if (outcome.status === "STOPPED") statusBadge = "🛑 Stopped";
  else if (outcome.status === "TIMED_OUT") statusBadge = "⏱️ Timed Out";

  lines.push(`## Proofline Review: ${statusBadge}`);
  lines.push("");
  lines.push(`**Review URL:** [${outcome.reviewUrl}](${outcome.reviewUrl})`);

  if (outcome.reason) {
    lines.push(`**Status Detail:** ${outcome.reason}`);
  }
  lines.push("");

  if (outcome.gaps.length > 0) {
    lines.push("### Assessment Gaps");
    lines.push("");
    lines.push(
      "| Assessment | Status | Incompleteness Kind | Unresolved Reason Codes |",
    );
    lines.push("| --- | --- | --- | --- |");
    for (const gap of outcome.gaps) {
      const id = gap.assessmentId
        ? `\`${gap.assessmentId.slice(0, 8)}\``
        : "(review)";
      const kind = gap.incompletenessKind ?? "—";
      const codes =
        gap.reasonCodes.length > 0 ? gap.reasonCodes.join(", ") : "—";
      lines.push(`| ${id} | \`${gap.status}\` | ${kind} | ${codes} |`);
    }
    lines.push("");
  }

  if (outcome.review) {
    const findings = extractFindings(outcome.review);
    lines.push(`### Findings (${findings.length})`);
    lines.push("");

    if (findings.length === 0) {
      lines.push("No open findings recorded.");
    } else {
      lines.push("| Severity | Lane | Domain | Location | Claim |");
      lines.push("| --- | --- | --- | --- | --- |");
      for (const f of findings) {
        let badge = "ℹ️ Notice";
        if (f.severity === "SERIOUS") badge = "🛑 Serious";
        else if (f.severity === "WARNING") badge = "⚠️ Warning";

        const loc = f.location
          ? `\`${f.location.path}:${f.location.startLine}${f.location.endLine > f.location.startLine ? `-${f.location.endLine}` : ""}\``
          : "—";

        const cleanClaim = f.claim.replace(/\|/g, "\\|").replace(/\n/g, " ");
        lines.push(
          `| ${badge} | \`${f.lane}\` | \`${f.riskDomain}\` | ${loc} | ${cleanClaim} |`,
        );
      }
    }
    lines.push("");
  }

  return lines.join("\n");
}

import {
  groupReviewFindings,
  type ReviewFindingGroup,
  type ReviewFindingOccurrence,
} from "./findings.js";
import { blockStart, destination, httpUrl, plain } from "./markdown.js";
import type { components } from "./schema.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

// The API's four finding severities, most severe first. A severity this SDK
// does not know yet still prints, after the ones it knows.
const SEVERITY_ORDER = ["CRITICAL", "SERIOUS", "WARNING", "NOTE"];
const SEVERITY_RANK = new Map(
  SEVERITY_ORDER.map((severity, index) => [severity, index]),
);
const UNKNOWN_RANK = SEVERITY_ORDER.length;
const DEFAULT_MAX_FINDINGS = 25;
const FINDINGS_LIMIT = 1_000;

export interface ReviewMarkdownOptions {
  /** Confirm the supplied review matches the review ID the caller requested. */
  requestedReviewId?: string;
  /** Review URL to link from the summary line; must be an http or https URL. */
  reviewUrl?: string;
  /**
   * How many findings to list, most severe first (default 25). Order within a
   * severity stays the order the review recorded.
   */
  maxFindings?: number;
}

function oneLine(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

// A value the renderer prints as code keeps its own characters: a path or an
// identifier with a backtick in it stays escaped text instead of closing the
// span early.
function codeSpan(text: string): string {
  const printable = [...text].every((char) => {
    const code = char.codePointAt(0) ?? 0;
    return code >= 0x20 && code !== 0x7f;
  });
  const plainText =
    text !== "" && printable && !text.includes("`") && !text.includes("\\");
  return plainText ? `\`${text}\`` : plain(text);
}

function isRecord(value: unknown): boolean {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validateOptions(options: ReviewMarkdownOptions): void {
  if (!isRecord(options))
    throw new TypeError("renderReviewMarkdown options must be an object");
  const { requestedReviewId, reviewUrl, maxFindings } = options;
  if (requestedReviewId !== undefined && typeof requestedReviewId !== "string")
    throw new TypeError("options.requestedReviewId must be a string");
  if (reviewUrl !== undefined) {
    if (typeof reviewUrl !== "string")
      throw new TypeError("options.reviewUrl must be a string");
    if (httpUrl(reviewUrl) === null)
      throw new TypeError("options.reviewUrl must be an http or https URL");
  }
  if (
    maxFindings !== undefined &&
    (!Number.isSafeInteger(maxFindings) ||
      maxFindings < 1 ||
      maxFindings > FINDINGS_LIMIT)
  )
    throw new TypeError(
      `options.maxFindings must be an integer from 1 to ${FINDINGS_LIMIT}`,
    );
}

function validateReview(review: Review, options: ReviewMarkdownOptions): void {
  validateOptions(options);
  if (!isRecord(review))
    throw new TypeError("renderReviewMarkdown requires a review object");
  if (typeof review.id !== "string" || review.id === "")
    throw new TypeError("review must include an id string");
  if (typeof review.status !== "string" || review.status === "")
    throw new TypeError(
      `review ${oneLine(review.id)} does not record a status`,
    );
  if (!Array.isArray(review.assessments))
    throw new TypeError(
      `review ${oneLine(review.id)} does not record an assessment list`,
    );
  if (
    options.requestedReviewId !== undefined &&
    review.id.toLowerCase() !== options.requestedReviewId.toLowerCase()
  )
    throw new TypeError(
      `requested review ${oneLine(options.requestedReviewId)}, but the server returned review ${oneLine(review.id)}; Markdown summary refused`,
    );
}

// A location is printed only for a verified repository read at the review's
// head, the same rule the SARIF export applies: a citation of another commit
// would point a reader at a line that may have moved.
function locationLabel(reference: EvidenceRef, head: string): string | null {
  if (reference.kind !== "repository_file") return null;
  if (reference.provenance_status !== "VERIFIED_REPOSITORY_READ") return null;
  if (typeof reference.commit_sha !== "string") return null;
  if (reference.commit_sha.toLowerCase() !== head) return null;
  const path = reference.repository_path;
  if (typeof path !== "string" || path === "") return null;
  if (path.startsWith("/") || path.includes("\\")) return null;
  if (
    path.split("/").some((part) => part === "" || part === "." || part === "..")
  )
    return null;
  const start = reference.start_line;
  if (typeof start !== "number" || !Number.isSafeInteger(start) || start < 1)
    return null;
  const end = reference.end_line;
  const range =
    typeof end === "number" && Number.isSafeInteger(end) && end > start
      ? `${start}-${end}`
      : `${start}`;
  return codeSpan(`${path}:${range}`);
}

function occurrenceLabel(
  occurrence: ReviewFindingOccurrence,
  head: string,
): string {
  const { source, finding } = occurrence;
  const location = Array.isArray(finding.evidence_refs)
    ? (finding.evidence_refs
        .map((reference) => locationLabel(reference, head))
        .find((label) => label !== null) ?? null)
    : null;
  if (source.kind === "code")
    return location === null ? "code" : `${location} (code)`;
  const environment = oneLine(source.environmentDisplayName);
  const name = environment === "" ? "environment" : plain(environment);
  return location === null ? name : `${location} in ${name}`;
}

function evidenceGaps(review: Review): string[] {
  const codes: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === "string" && oneLine(value) !== "")
      codes.push(oneLine(value));
  };
  if (Array.isArray(review.incomplete_causes))
    review.incomplete_causes.forEach(add);
  const code = review.code_assessment ?? null;
  if (code !== null) {
    add(code.incompleteness_kind);
    for (const reason of code.reason_codes ?? []) add(reason);
  }
  for (const assessment of review.assessments) {
    if (!isRecord(assessment)) continue;
    add(assessment.incompleteness_kind);
    for (const reason of assessment.reason_codes ?? []) add(reason);
    add(assessment.release_evidence_gap);
  }
  return [...new Set(codes)];
}

function subject(review: Review): string | null {
  const repository = review.repository_full_name;
  const name =
    typeof repository === "string" && oneLine(repository) !== ""
      ? codeSpan(oneLine(repository))
      : null;
  const number = review.pull_request_number;
  const change =
    typeof number === "number" && Number.isSafeInteger(number) && number > 0
      ? `#${number}`
      : null;
  const kind = oneLine(review.kind ?? "")
    .toLowerCase()
    .replaceAll("_", " ");
  const label = kind === "" ? null : kind;
  const parts = [name, change, label].filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(" ");
}

function severityOf(occurrence: ReviewFindingOccurrence): string {
  const severity = occurrence.finding.severity;
  return typeof severity === "string" && oneLine(severity) !== ""
    ? oneLine(severity)
    : "UNKNOWN";
}

function severityRank(group: ReviewFindingGroup): number {
  const first = group.occurrences[0] as ReviewFindingOccurrence;
  return SEVERITY_RANK.get(severityOf(first)) ?? UNKNOWN_RANK;
}

function bullet(occurrences: ReviewFindingOccurrence[], head: string): string {
  const first = occurrences[0];
  const claim =
    first === undefined ? "" : oneLine(String(first.finding.claim ?? ""));
  const label =
    claim === ""
      ? `Finding ${codeSpan(oneLine(String(first?.finding.id ?? "unknown")))}`
      : blockStart(plain(claim));
  const places = occurrences.map((occurrence) =>
    occurrenceLabel(occurrence, head),
  );
  const resolved = occurrences.every(
    (occurrence) => occurrence.finding.lifecycle_state === "RESOLVED",
  );
  const where = places.length === 0 ? "" : ` — ${places.join(", ")}`;
  return `- ${label}${where}${resolved ? " (RESOLVED)" : ""}`;
}

/**
 * Renders one review as GitHub-flavored Markdown for a pull request comment, a
 * CI job summary or a chat message: the review's status, what it covers, its
 * findings grouped by severity, and the evidence gaps that keep a result from
 * being complete.
 *
 * Findings recorded with the same supplied fingerprint are shown once with
 * every place they were recorded, code findings before environment findings.
 * A location is printed only for a verified repository read at the review's
 * head. Every claim, environment name and gap code is rendered as text: inline
 * Markdown, raw HTML, code spans, mentions and URL autolinks in reviewer or
 * repository text are neutralised, and the only link emitted is `reviewUrl`.
 */
export function renderReviewMarkdown(
  review: Review,
  options: ReviewMarkdownOptions = {},
): string {
  validateReview(review, options);
  const head =
    typeof review.head_commit_sha === "string"
      ? review.head_commit_sha.toLowerCase()
      : "";
  // The limit is applied after the severity order, not before it: a review cut
  // off at `maxFindings` keeps its most severe findings instead of dropping a
  // CRITICAL that was recorded after a NOTE. Sorting is stable, so findings of
  // the same severity stay in the order the review recorded them.
  const groups = groupReviewFindings(review).sort(
    (left, right) => severityRank(left) - severityRank(right),
  );
  const maxFindings = options.maxFindings ?? DEFAULT_MAX_FINDINGS;
  const shown = groups.slice(0, maxFindings);
  const blocks: string[] = [
    `### Proofline review: ${plain(oneLine(review.status))}`,
  ];

  const counts = new Map<string, number>();
  for (const group of groups) {
    const severity = severityOf(
      group.occurrences[0] as ReviewFindingOccurrence,
    );
    counts.set(severity, (counts.get(severity) ?? 0) + 1);
  }
  const summary: string[] = [];
  const subjectLine = subject(review);
  if (subjectLine !== null) summary.push(subjectLine);
  const counted = `${groups.length} finding${groups.length === 1 ? "" : "s"}`;
  if (groups.length === 0) {
    summary.push("no findings");
  } else {
    const severities = [...counts.entries()]
      .sort(
        ([left], [right]) =>
          (SEVERITY_RANK.get(left) ?? UNKNOWN_RANK) -
            (SEVERITY_RANK.get(right) ?? UNKNOWN_RANK) ||
          left.localeCompare(right),
      )
      .map(([severity, count]) => `${count} ${plain(severity)}`);
    summary.push(`${counted} (${severities.join(", ")})`);
  }
  const reviewUrl =
    options.reviewUrl === undefined ? null : httpUrl(options.reviewUrl);
  if (reviewUrl !== null) summary.push(`[review](${destination(reviewUrl)})`);
  blocks.push(summary.join(" · "));

  const gaps = evidenceGaps(review);
  if (gaps.length > 0)
    blocks.push(`**Evidence gaps:** ${gaps.map(codeSpan).join(", ")}.`);

  if (groups.length === 0) {
    blocks.push("No findings recorded.");
  } else {
    const bySeverity = new Map<string, ReviewFindingOccurrence[][]>();
    for (const group of shown) {
      const severity = severityOf(
        group.occurrences[0] as ReviewFindingOccurrence,
      );
      const list = bySeverity.get(severity) ?? [];
      list.push(group.occurrences);
      bySeverity.set(severity, list);
    }
    const ordered = [...bySeverity.entries()].sort(
      ([left], [right]) =>
        (SEVERITY_RANK.get(left) ?? UNKNOWN_RANK) -
          (SEVERITY_RANK.get(right) ?? UNKNOWN_RANK) ||
        left.localeCompare(right),
    );
    for (const [severity, findings] of ordered) {
      blocks.push(`#### ${plain(severity)}`);
      blocks.push(
        findings.map((occurrences) => bullet(occurrences, head)).join("\n"),
      );
    }
    const hidden = groups.length - shown.length;
    if (hidden > 0)
      blocks.push(
        `… and ${hidden} more finding${hidden === 1 ? "" : "s"} not shown.`,
      );
  }

  blocks.push(
    `_Rendered from review ${codeSpan(oneLine(review.id))}; finding text quotes review output and repository content._`,
  );
  return blocks.join("\n\n");
}

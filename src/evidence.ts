import type { components } from "./schema.js";
import { blockStart, destination, httpUrl, plain } from "./walkthrough.js";

type Finding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];
type ReviewCommits = Pick<
  components["schemas"]["CustomerReviewDetail"],
  "kind" | "head_commit_sha" | "base_commit_sha"
>;

// GitHub still acts on an escaped or entity-encoded mention, issue reference or
// math delimiter. A span around that one character stops it. The same span
// covers the URLs `plain` leaves bare: ftp://, and any that start mid-word.
function inert(value: unknown): string {
  if (typeof value !== "string") return "";
  return plain(value)
    .trim()
    .replace(
      /&#64;|\\#|\$|(?<=GH)-(?=\d)|(?<=https?|ftp):(?=\/\/)|(?<=www)\./gi,
      (match) =>
        `<span>${match === "&#64;" ? "@" : match === "\\#" ? "#" : match}</span>`,
    );
}

function fullSha(value: unknown): string | null {
  return typeof value === "string" &&
    /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i.test(value)
    ? value.toLowerCase()
    : null;
}

function commitPosition(reference: EvidenceRef, review: ReviewCommits): string {
  const verb =
    reference.provenance_status === "VERIFIED_REPOSITORY_READ"
      ? "read"
      : "cited";
  const sha = fullSha(reference.commit_sha);
  const at = `\`${sha?.slice(0, 7)}\``;
  const missing = reference.commit_sha
    ? "commit not recorded as a full SHA"
    : "commit not recorded";
  // A companion's commits are never compared with this review's.
  if (
    reference.kind === "companion_repository_file" ||
    reference.companion_repository
  ) {
    const repository = inert(reference.companion_repository);
    const name = repository
      ? `companion repository ${repository}`
      : "a companion repository whose name is not recorded";
    return sha === null
      ? `${verb} in ${name}; ${missing}`
      : `${verb} at commit ${at} of ${name}`;
  }
  if (sha === null) return `${verb}; ${missing}`;
  const head = fullSha(review.head_commit_sha);
  const base = fullSha(review.base_commit_sha);
  // A patch review's head is an ID derived from the patch, not a commit.
  const patch = review.kind === "PATCH";
  if (sha === head)
    return patch
      ? `${verb} at the reviewed patch, revision ${at} (not a commit)`
      : `${verb} at the reviewed head ${at}`;
  if (sha === base) return `${verb} at the base commit ${at}`;
  if (head && base) return `${verb} at another commit ${at}`;
  if (head)
    return `${verb} at commit ${at}, not the reviewed ${patch ? "patch revision" : "head"}; the review records no base commit`;
  if (base)
    return `${verb} at commit ${at}, not the base commit; the review records no head commit`;
  return `${verb} at commit ${at}; the review records no head or base commit`;
}

function referenceItem(reference: EvidenceRef, review?: ReviewCommits): string {
  const label = inert(reference.label) || "unlabelled reference";
  const url = typeof reference.url === "string" ? httpUrl(reference.url) : null;
  // A trailing backslash would escape the link's closing parenthesis.
  const name =
    url === null
      ? blockStart(label)
      : `[${label}](${destination(url).replaceAll("\\", "%5C")})`;
  const parts = [name, inert(reference.provenance_status) || "not recorded"];
  const isFile =
    reference.kind === "repository_file" ||
    reference.kind === "companion_repository_file" ||
    typeof reference.repository_path === "string";
  if (review !== undefined && isFile)
    parts.push(commitPosition(reference, review));
  const legacy = inert(reference.legacy_text);
  const item = `- ${parts.join(" — ")}`;
  return legacy ? `${item}\n  - Legacy text: ${legacy}` : item;
}

// The API gives a reference no ID: two are the same when every field that says
// what was cited, and how, is equal.
function identity(reference: EvidenceRef): string {
  return JSON.stringify([
    reference.kind,
    reference.label,
    reference.url,
    reference.provenance_status,
    reference.legacy_text,
    reference.companion_repository,
    reference.commit_sha,
    reference.repository_path,
    reference.start_line,
    reference.end_line,
    reference.workflow_run_id,
    reference.workflow_attempt,
  ]);
}

/**
 * Renders what one finding rests on as GitHub-flavored Markdown for a CI job
 * summary or a pull request comment: severity and claim, evidence class, the
 * reviewer's explanation when recorded, then each cited reference once.
 *
 * Pass the review that recorded the finding to say whether each cited file is
 * at the reviewed head, the base commit or another commit. Only a
 * `VERIFIED_REPOSITORY_READ` is called read. A companion repository's commit is
 * never compared with the review's.
 *
 * Recorded text stays text, and only HTTP and HTTPS URLs become links.
 */
export function renderFindingEvidenceMarkdown(
  finding: Finding,
  review?: ReviewCommits,
): string {
  if (
    typeof finding?.severity !== "string" ||
    typeof finding.claim !== "string" ||
    !Array.isArray(finding.evidence_refs)
  )
    throw new TypeError("renderFindingEvidenceMarkdown requires a finding");
  if (review !== undefined && (review === null || typeof review !== "object"))
    throw new TypeError(
      "renderFindingEvidenceMarkdown requires a review object or no review",
    );
  const blocks = [
    `## ${inert(finding.severity)}: ${inert(finding.claim)}`,
    `**Evidence class:** ${inert(finding.evidence_class) || "not recorded"}`,
  ];
  const explanation = inert(
    finding.supporting_evidence?.explanation?.untrusted_text,
  );
  if (explanation) blocks.push(`**Reviewer's explanation:** ${explanation}`);
  const references = new Map<string, EvidenceRef>();
  for (const reference of [
    ...finding.evidence_refs,
    ...(finding.supporting_evidence?.evidence_refs ?? []),
  ]) {
    if (reference !== null && typeof reference === "object")
      references.set(identity(reference), reference);
  }
  blocks.push(
    "**Cited references**",
    references.size === 0
      ? "No cited references are recorded."
      : Array.from(references.values(), (reference) =>
          referenceItem(reference, review),
        ).join("\n"),
  );
  return blocks.join("\n\n");
}

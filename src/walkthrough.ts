import type { WalkthroughRead, WalkthroughText } from "./knowledge.js";
import {
  blockStart,
  destination,
  escapeFragment,
  escapeText,
  httpUrl,
} from "./markdown.js";
import type { components } from "./schema.js";

type WalkthroughData = components["schemas"]["WalkthroughData"];

interface CitationView {
  commit_sha: string;
  path: WalkthroughText;
  start_line: number;
  end_line: number;
}

interface PartView {
  number: number;
  title?: WalkthroughText | null;
  description?: WalkthroughText | null;
  explanation?: { text: WalkthroughText; citation: CitationView }[];
}

interface ScorecardView {
  text: WalkthroughText;
  findings?: { id: string; claim: WalkthroughText }[];
}

interface WalkthroughView {
  purpose?: WalkthroughText | null;
  purpose_quote?: WalkthroughText | null;
  parts?: PartView[];
  scorecard_explanation?: ScorecardView | null;
  truncated?: boolean;
}

// The MCP read and the REST WalkthroughData answer carry the same fields;
// only `message` is added by the SDK.
interface ReadView {
  provider: string;
  provider_host?: string | null;
  repository_name?: WalkthroughText | null;
  change_title?: WalkthroughText | null;
  walkthrough?: WalkthroughView | null;
  walkthrough_url?: string | null;
  message?: string | null;
}

// Host-built references become links at the title's first use; any later use
// stays plain text. A reference without a web address never splits the text,
// because a split inside `https://` would hide it from the escapes.
function linkedText(text: WalkthroughText): string {
  let rest = text.untrusted_text;
  let out = "";
  for (const reference of text.references ?? []) {
    const title = reference?.untrusted_text;
    const url =
      typeof reference?.url === "string" ? httpUrl(reference.url) : null;
    if (url === null || typeof title !== "string" || title === "") continue;
    const at = rest.indexOf(title);
    if (at === -1) continue;
    out += escapeFragment(rest.slice(0, at));
    out += `[${escapeFragment(title)}](${destination(url)})`;
    rest = rest.slice(at + title.length);
  }
  return out + escapeFragment(rest);
}

function lineRange(citation: CitationView): string | null {
  const { start_line: start, end_line: end } = citation;
  if (!Number.isSafeInteger(start) || start < 1) return null;
  if (!Number.isSafeInteger(end) || end <= start) return String(start);
  return `${start}-${end}`;
}

function citationLabel(citation: CitationView): string {
  const path = citation.path?.untrusted_text;
  const name =
    typeof path === "string" && path.trim() !== ""
      ? escapeText(path)
      : "source";
  const range = lineRange(citation);
  return range === null ? name : `${name}:${range}`;
}

// What the server writes in place of a protected value and of a credential.
const WITHHELD = /\[withheld:|<REDACTED:/;

// A citation links to its pinned commit on the recorded provider host. A read
// that withholds the repository name or part of the path, names another
// provider or carries no full commit keeps the citation as plain text instead
// of a dead link.
function citationTarget(read: ReadView, citation: CitationView): string | null {
  const { provider } = read;
  if (provider !== "github" && provider !== "gitlab") return null;
  const host = read.provider_host;
  if (typeof host !== "string") return null;
  // A self-managed GitLab can live below a path, as in `example.com/gitlab`.
  const [authority = "", ...below] = host.split("/");
  if (
    !/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(authority) ||
    (below.length > 0 && provider !== "gitlab") ||
    below.some(
      (part) => !/^[A-Za-z0-9._-]+$/.test(part) || /^(?:\.{1,2}|-)$/.test(part),
    )
  )
    return null;
  const repository = read.repository_name?.untrusted_text;
  const segments = typeof repository === "string" ? repository.split("/") : [];
  if (
    segments.length < 2 ||
    segments.some((part) => part === "" || part === "." || part === "..")
  )
    return null;
  const sha = citation.commit_sha;
  if (
    typeof sha !== "string" ||
    !/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(sha)
  )
    return null;
  const path = citation.path?.untrusted_text;
  const parts =
    typeof path === "string" && !WITHHELD.test(path) ? path.split("/") : [];
  if (
    parts.length === 0 ||
    parts.some((part) => part === "" || part === "." || part === "..")
  )
    return null;
  const encodedRepository = segments.map(encodeURIComponent).join("/");
  const encodedPath = parts.map(encodeURIComponent).join("/");
  const prefix = provider === "gitlab" ? "/-/blob/" : "/blob/";
  const range = lineRange(citation);
  const anchor =
    range === null
      ? ""
      : provider === "gitlab"
        ? `#L${range}`
        : `#L${range.replace("-", "-L")}`;
  return httpUrl(
    `https://${host}/${encodedRepository}${prefix}${sha}/${encodedPath}${anchor}`,
  );
}

function citationMarkdown(read: ReadView, citation: CitationView): string {
  const label = citationLabel(citation);
  const target = citationTarget(read, citation);
  return target === null ? label : `[${label}](${destination(target)})`;
}

/**
 * Renders a stored walkthrough as GitHub-flavored Markdown for a pull request
 * comment, a CI job summary or a chat message. The rendered document follows
 * the walkthrough's reading order: the change title, the purpose and its
 * quote, each numbered part with its description and cited sentences, the
 * scorecard explanation, then a truncation note that links to
 * `walkthrough_url`.
 *
 * Every `untrusted_text` is rendered as text: inline Markdown, raw HTML, code
 * spans, mentions and URL autolinks in repository or model text are
 * neutralised, and links are emitted only for the host-built `references` and
 * for citations at their recorded provider host. When the read has no stored
 * walkthrough, the result is the read's `message` and the console link, so a
 * comment can still say how to request one.
 */
export function renderWalkthroughMarkdown(
  read: WalkthroughRead | WalkthroughData,
): string {
  if (read === null || typeof read !== "object")
    throw new TypeError(
      "renderWalkthroughMarkdown requires a walkthrough read",
    );
  const source: ReadView = read;
  const blocks: string[] = [];
  const title = source.change_title?.untrusted_text;
  if (typeof title === "string" && title.trim() !== "")
    blocks.push(`## ${escapeText(title)}`);
  const walkthrough = source.walkthrough ?? null;
  if (walkthrough === null) {
    const message = source.message;
    if (typeof message === "string" && message.trim() !== "")
      blocks.push(message.trim());
    const page =
      typeof source.walkthrough_url === "string"
        ? httpUrl(source.walkthrough_url)
        : null;
    if (page !== null)
      blocks.push(
        `Open the walkthrough page in the Proofline console: [walkthrough page](${destination(page)}).`,
      );
    return blocks.join("\n\n");
  }
  const purpose = walkthrough.purpose ?? null;
  if (purpose !== null && typeof purpose.untrusted_text === "string") {
    const rendered = blockStart(linkedText(purpose)).trim();
    if (rendered !== "") blocks.push(rendered);
  }
  const quote = walkthrough.purpose_quote ?? null;
  if (quote !== null && typeof quote.untrusted_text === "string") {
    const rendered = blockStart(linkedText(quote)).trim();
    if (rendered !== "") blocks.push(`> ${rendered}`);
  }
  for (const part of walkthrough.parts ?? []) {
    if (part === null || typeof part !== "object") continue;
    const heading = part.title ?? null;
    blocks.push(
      heading !== null &&
        typeof heading.untrusted_text === "string" &&
        heading.untrusted_text.trim() !== ""
        ? `### ${part.number}. ${linkedText(heading).trim()}`
        : `### ${part.number}`,
    );
    const description = part.description ?? null;
    if (
      description !== null &&
      typeof description.untrusted_text === "string"
    ) {
      const rendered = blockStart(linkedText(description)).trim();
      if (rendered !== "") blocks.push(rendered);
    }
    const lines: string[] = [];
    for (const entry of part.explanation ?? []) {
      if (entry === null || typeof entry !== "object") continue;
      const text = entry.text;
      if (text === null || typeof text !== "object") continue;
      const sentence = blockStart(linkedText(text)).trim();
      const citation = citationMarkdown(source, entry.citation);
      lines.push(
        sentence === "" ? `- (${citation})` : `- ${sentence} (${citation})`,
      );
    }
    if (lines.length > 0) blocks.push(lines.join("\n"));
  }
  const scorecard = walkthrough.scorecard_explanation ?? null;
  if (scorecard !== null && typeof scorecard === "object") {
    blocks.push("### Scorecard explanation");
    const text = scorecard.text ?? null;
    if (text !== null && typeof text.untrusted_text === "string") {
      const rendered = blockStart(linkedText(text)).trim();
      if (rendered !== "") blocks.push(rendered);
    }
    const items: string[] = [];
    for (const finding of scorecard.findings ?? []) {
      const claim = finding?.claim;
      if (claim === null || typeof claim !== "object") continue;
      const rendered = blockStart(linkedText(claim)).trim();
      if (rendered !== "") items.push(`- ${rendered}`);
    }
    if (items.length > 0) blocks.push(items.join("\n"));
  }
  if (walkthrough.truncated === true) {
    const page =
      typeof source.walkthrough_url === "string"
        ? httpUrl(source.walkthrough_url)
        : null;
    blocks.push(
      page === null
        ? "This walkthrough is truncated."
        : `This walkthrough is truncated. Read the full walkthrough in the Proofline console: [walkthrough page](${destination(page)}).`,
    );
  }
  return blocks.join("\n\n");
}

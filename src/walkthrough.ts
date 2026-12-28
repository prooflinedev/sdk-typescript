import type { WalkthroughRead, WalkthroughText } from "./knowledge.js";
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

// Markdown and HTML metacharacters in repository or model text are escaped:
// a walkthrough never becomes markup in the page that renders it.
const escapes: Record<string, string> = {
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

export function plain(text: string): string {
  let out = "";
  for (const char of text.replace(/\s+/gu, " ")) {
    out += escapes[char] ?? char;
  }
  return out
    .replace(/\b(https?):\/\//gi, "$1&#58;//")
    .replace(/\bwww\./gi, "www&#46;");
}

// A paragraph never starts as a list, an ordered item or a heading: the
// renderer's own text keeps its shape.
export function blockStart(text: string): string {
  return text
    .replace(/^([-+])/, "\\$1")
    .replace(/^(\d{1,9})([.)])(\s|$)/, "$1\\$2$3");
}

export function httpUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function destination(url: string): string {
  return url
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll("<", "%3C")
    .replaceAll(">", "%3E");
}

function inlineLink(label: string, href: unknown): string {
  if (typeof href !== "string") return label;
  const url = httpUrl(href);
  return url === null ? label : `[${label}](${destination(url)})`;
}

// Host-built references become links at the title's first use; any later use
// stays plain text.
function linkedText(text: WalkthroughText): string {
  let rest = text.untrusted_text;
  let out = "";
  for (const reference of text.references ?? []) {
    const title = reference?.untrusted_text;
    if (typeof title !== "string" || title === "") continue;
    const at = rest.indexOf(title);
    if (at === -1) continue;
    out += plain(rest.slice(0, at));
    out += inlineLink(plain(title), reference.url);
    rest = rest.slice(at + title.length);
  }
  return out + plain(rest);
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
      ? plain(path).trim()
      : "source";
  const range = lineRange(citation);
  return range === null ? name : `${name}:${range}`;
}

// A citation links to its pinned commit on the recorded provider host. A read
// that withholds the repository name, names another provider or carries no
// full commit keeps the citation as plain text instead of a dead link.
function citationTarget(read: ReadView, citation: CitationView): string | null {
  const { provider } = read;
  if (provider !== "github" && provider !== "gitlab") return null;
  const host = read.provider_host;
  if (typeof host !== "string" || !/^[A-Za-z0-9.-]+(?::\d{1,5})?$/.test(host))
    return null;
  const repository = read.repository_name?.untrusted_text;
  const segments = typeof repository === "string" ? repository.split("/") : [];
  if (
    segments.length < 2 ||
    segments.some((part) => part === "" || part === "." || part === "..")
  )
    return null;
  const sha = citation.commit_sha;
  if (typeof sha !== "string" || !/^[0-9a-fA-F]{40}$/.test(sha)) return null;
  const path = citation.path?.untrusted_text;
  const parts = typeof path === "string" ? path.split("/") : [];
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
    blocks.push(`## ${plain(title).trim()}`);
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
    const partTitle = part.title?.untrusted_text;
    blocks.push(
      typeof partTitle === "string" && partTitle.trim() !== ""
        ? `### ${part.number}. ${plain(partTitle).trim()}`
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
      const sentence = linkedText(text).trim();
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
      const rendered = linkedText(claim).trim();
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

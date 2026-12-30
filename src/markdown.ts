// Shared Markdown escaping for the SDK's renderers. Repository and model text
// must stay text: a claim, a walkthrough sentence or a review summary never
// becomes markup in the page that renders it.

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

export function inlineLink(label: string, href: unknown): string {
  if (typeof href !== "string") return label;
  const url = httpUrl(href);
  return url === null ? label : `[${label}](${destination(url)})`;
}

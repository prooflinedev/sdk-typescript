// Escape Markdown and HTML in repository and model text.
const escapes: Record<string, string> = {
  "\\": "\\\\",
  "`": "\\`",
  "*": "\\*",
  _: "\\_",
  "[": "\\[",
  "]": "\\]",
  // GitHub links an issue number even after an escaped sign.
  "#": "#&#8203;",
  "~": "\\~",
  "|": "\\|",
  "<": "&lt;",
  ">": "&gt;",
  "&": "&amp;",
  "!": "\\!",
  // Both providers decode a character reference before they look for mentions
  // and email addresses, so `&#64;` alone would still notify someone. The
  // zero-width space after the sign stops the match.
  "@": "@&#8203;",
};

export function normalizeLine(raw: string): string {
  return raw
    .replace(/[\n\r\t]/gu, " ")
    .replace(/[\p{Cc}\p{Bidi_Control}]/gu, "\uFFFD")
    .replace(/\s+/gu, " ");
}

// Keep spaces next to links when a walkthrough splits a sentence into fragments.
export function escapeFragment(text: string): string {
  let out = "";
  for (const char of normalizeLine(text)) {
    out += escapes[char] ?? char;
  }
  // URLs are broken the same way. GitHub links one that follows an underscore
  // too, so no word boundary is required before it.
  return out
    .replaceAll("://", ":&#8203;//")
    .replace(/(www)\./gi, "$1&#8203;.")
    .replace(/(?<![\p{L}\p{N}])(GH)-(?=\d)/giu, "$1&#8203;-");
}

export function escapeText(text: string): string {
  return escapeFragment(text).trim();
}

// Trim first so leading spaces cannot hide list markers or GitLab commands
// such as `/approve` that would run as the person posting the comment.
export function blockStart(text: string): string {
  return text
    .trimStart()
    .replace(/^([-+/])/, "\\$1")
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

// `URL` leaves these characters in a query, where Markdown would end the link,
// open a code span or decode a character reference.
export function destination(url: string): string {
  return url
    .replace(
      /[()<>\\`]/g,
      (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
    )
    .replace(/&(?=#?\w+;)/g, "&amp;");
}

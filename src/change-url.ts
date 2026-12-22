import type { ResolveSourceRepositoryParameters } from "./operations.js";

type SourceQuery = NonNullable<ResolveSourceRepositoryParameters["query"]>;

interface ChangeTarget {
  source: SourceQuery;
  number: number;
}

/** Parses canonical GitHub PR and GitLab MR links without contacting the source. */
export function parseChangeUrl(input: string): ChangeTarget {
  const invalid = () =>
    new TypeError(
      "change URL must be a canonical HTTPS pull or merge request URL",
    );
  // Refuse ambiguous URL normalization, encoded separators and userinfo.
  if (
    typeof input !== "string" ||
    input !== input.trim() ||
    !/^https:\/\/[^/?#@]+(?:[/?#]|$)/i.test(input) ||
    /[\\\x00-\x20\x7f]/.test(input)
  )
    throw invalid();
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw invalid();
  }
  if (url.protocol !== "https:" || url.username || url.password) throw invalid();
  const rawPath = input.match(/^https:\/\/[^/?#]+(\/[^?#]*)?/i)?.[1] ?? "";
  if (rawPath !== url.pathname || rawPath.includes("%")) throw invalid();
  const github = /^\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/.exec(rawPath);
  const gitlab =
    /^\/((?:[\w.-]+\/)+[\w.-]+)\/-\/merge_requests\/([1-9]\d*)\/?$/.exec(
      rawPath,
    );
  const match = github ?? gitlab;
  if (!match) throw invalid();
  const fullName = match[1];
  if (
    !fullName ||
    fullName.split("/").some((part) => part === "." || part === "..")
  )
    throw invalid();
  const number = Number(match[2]);
  if (!Number.isSafeInteger(number)) throw invalid();
  return {
    source: {
      provider: github ? "github" : "gitlab",
      host: url.host,
      full_name: fullName,
    },
    number,
  };
}

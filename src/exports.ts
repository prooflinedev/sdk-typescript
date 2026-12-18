import type { paths } from "./schema.js";
import { ProoflineError } from "./transport.js";

export type ExportParameters =
  paths["/api/v1/organizations/{org_id}/exports/{dataset}"]["get"]["parameters"];
export interface ExportPage {
  format: "csv" | "ndjson";
  text: string;
  rows: Record<string, unknown>[];
  version: 1 | 2;
  settledUntil: string;
  nextCursor: string | null;
}

// Version 2 of the finding datasets adds code-lane rows. Version 1 stays accepted from servers
// that have not moved to version 2.
const versions: Record<string, readonly string[]> = {
  findings: ["1", "2"],
  finding_validations: ["1", "2"],
};

function invalid(): never {
  throw new ProoflineError(
    200,
    "urn:proofline:sdk:invalid-response",
    "the export body or metadata is invalid",
  );
}

// RFC4180 fields retain embedded newlines, commas and doubled quotes.
function csv(text: string): Record<string, unknown>[] {
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === "," || c === "\n" || c === "\r") {
      record.push(field);
      field = "";
      closed = false;
      if (c !== ",") {
        records.push(record);
        record = [];
        if (c === "\r" && text[i + 1] === "\n") i += 1;
      }
    } else if (c === '"' && field === "" && !closed) quoted = true;
    else {
      if (closed || c === '"') invalid();
      field += c;
    }
  }
  if (quoted) invalid();
  if (field !== "" || record.length || closed) records.push([...record, field]);
  const columns = records.shift();
  if (!columns || new Set(columns).size !== columns.length) invalid();
  return records.map((row) => {
    if (row.length !== columns.length) invalid();
    return Object.fromEntries(columns.map((name, i) => [name, row[i]]));
  });
}

export function decodeExport(
  text: string,
  headers: Headers,
  format: "csv" | "ndjson",
  dataset: string,
): ExportPage {
  const media = format === "csv" ? "text/csv" : "application/x-ndjson";
  const settledUntil = headers.get("x-proofline-export-settled-until");
  const version = headers.get("x-proofline-export-version") ?? "";
  if (
    headers.get("content-type")?.split(";")[0]?.trim() !== media ||
    !(versions[dataset] ?? ["1"]).includes(version) ||
    !settledUntil ||
    !Number.isFinite(Date.parse(settledUntil))
  )
    invalid();
  let rows: Record<string, unknown>[];
  try {
    rows =
      format === "csv"
        ? csv(text)
        : text
            .split(/\r?\n/)
            .filter((line) => line.trim())
            .map((line) => {
              const row: unknown = JSON.parse(line);
              if (!row || typeof row !== "object" || Array.isArray(row))
                invalid();
              return row as Record<string, unknown>;
            });
    if (rows.some((row) => String(row.dataset_version) !== version)) invalid();
  } catch {
    invalid();
  }
  return {
    format,
    text,
    rows,
    version: version === "2" ? 2 : 1,
    settledUntil,
    nextCursor: headers.get("x-proofline-export-next-cursor"),
  };
}

/** The export API's longest window: 31 days of UTC time, which has no daylight-saving shifts. */
const MAX_WINDOW_MS = 31 * 24 * 60 * 60 * 1000;
// Keyed by every documented value, so a contract change fails the type check.
const DATASETS = new Set<string>(
  Object.keys({
    reviews: true,
    finding_outcomes: true,
    finding_validations: true,
    spend: true,
    findings: true,
  } satisfies Record<ExportParameters["path"]["dataset"], true>),
);
const GROUPINGS = new Set<string>(
  Object.keys({
    repository: true,
    environment: true,
    risk_domain: true,
    severity: true,
    subject_kind: true,
  } satisfies Record<NonNullable<ExportParameters["query"]["group_by"]>, true>),
);
const QUERY_KEYS = new Set(["from", "to", "format", "group_by", "cursor"]);
const OPTION_KEYS = new Set(["maxPages", "maxWindows"]);

/** One export window: inclusive `from`, exclusive `to`. */
export interface ExportWindow {
  from: string;
  to: string;
}

export interface ExportRangeOptions {
  /** Pages to read in each window, from 1 to 1,000. Defaults to 100. */
  maxPages?: number;
  /** Windows the range may split into, from 1 to 1,000. Defaults to 100. */
  maxWindows?: number;
}

export interface ExportRangePage extends ExportPage {
  /** The window this page belongs to. */
  window: ExportWindow;
}

// RFC 3339 with at most millisecond precision, which Date arithmetic keeps exact.
const RFC3339 =
  /^\d{4}-\d{2}-\d{2}[Tt]\d{2}:\d{2}:\d{2}(\.\d{1,3})?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

function instant(value: unknown, name: string): number {
  if (typeof value === "string" && RFC3339.test(value)) {
    // Date rolls invalid fields over, such as February 30 or 24:00, so format them back.
    const fields = value.slice(0, 19).toUpperCase();
    const utc = Date.parse(`${fields}Z`);
    if (Number.isFinite(utc) && new Date(utc).toISOString().startsWith(fields))
      return Date.parse(value.toUpperCase());
  }
  throw new TypeError(
    `query.${name} must be an RFC 3339 date-time with at most millisecond precision`,
  );
}

/**
 * Validates a range export and splits its window into consecutive windows of at most
 * 31 days. The first window starts at the caller's `from` and the last ends at the
 * caller's `to`, both as written; each window ends exactly where the next begins.
 * `iterExportPages` and `exportReviews` still check `maxPages` and `format` before
 * their first request.
 */
export function exportRange(
  parameters: ExportParameters,
  options: ExportRangeOptions,
) {
  if (
    typeof parameters !== "object" ||
    parameters === null ||
    typeof parameters.path !== "object" ||
    parameters.path === null ||
    typeof parameters.query !== "object" ||
    parameters.query === null
  )
    throw new TypeError("a range export requires path and query objects");
  // Copy once, so a change while a page is yielded cannot reach later windows.
  const path = { ...parameters.path };
  const query = { ...parameters.query };
  if (!DATASETS.has(path.dataset))
    throw new TypeError(
      `path.dataset must be one of ${[...DATASETS].join(", ")}`,
    );
  for (const key of Object.keys(query))
    if (!QUERY_KEYS.has(key))
      throw new TypeError(`query.${key} is not an export query parameter`);
  if (query.cursor !== undefined && query.cursor !== null)
    throw new TypeError(
      "a cursor belongs to one window; resume it with iterExportPages",
    );
  if (query.group_by !== undefined && query.group_by !== null) {
    if (path.dataset !== "finding_outcomes")
      throw new TypeError("query.group_by applies only to finding_outcomes");
    if (!GROUPINGS.has(query.group_by))
      throw new TypeError(
        `query.group_by must be one of ${[...GROUPINGS].join(", ")}`,
      );
  }
  if (typeof options !== "object" || options === null)
    throw new TypeError("options must be an object");
  for (const key of Object.keys(options))
    if (!OPTION_KEYS.has(key))
      throw new TypeError(`${key} is not a range export option`);
  const maxWindows = options.maxWindows ?? 100;
  if (!Number.isSafeInteger(maxWindows) || maxWindows < 1 || maxWindows > 1_000)
    throw new TypeError("maxWindows must be an integer from 1 to 1000");
  const start = instant(query.from, "from");
  const end = instant(query.to, "to");
  if (start >= end)
    throw new TypeError("query.from must be earlier than query.to");
  const count = Math.ceil((end - start) / MAX_WINDOW_MS);
  if (count > maxWindows)
    throw new TypeError(
      `the range needs ${count} windows of 31 days, more than maxWindows (${maxWindows})`,
    );
  const edges = [query.from];
  for (let index = 1; index < count; index += 1)
    edges.push(new Date(start + index * MAX_WINDOW_MS).toISOString());
  edges.push(query.to);
  const windows = edges
    .slice(1)
    .map((to, index) => ({ from: edges[index] as string, to }));
  return { path, query, windows };
}

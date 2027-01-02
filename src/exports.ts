import type { paths } from "./schema.js";
import { ProoflineError, requireUuid } from "./transport.js";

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

const datasets = [
  "reviews",
  "finding_outcomes",
  "finding_validations",
  "spend",
  "findings",
];
const groupings = [
  "repository",
  "environment",
  "risk_domain",
  "severity",
  "subject_kind",
];
const rfc3339 =
  /^(\d{4}-\d{2}-\d{2})[Tt]((?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d+))?([Zz]|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function exportInstant(value: string, name: string): bigint {
  const match =
    typeof value === "string" && value.length <= 64 && rfc3339.exec(value);
  const invalid = () =>
    new TypeError(
      `export ${name} must be an RFC3339 timestamp with a timezone (at most 64 characters)`,
    );
  if (!match) throw invalid();
  const [, date, time, fraction = "", zone] = match;
  // Date.parse normalizes impossible dates such as February 30.
  const day = new Date(`${date}T00:00:00Z`);
  if (
    !Number.isFinite(day.getTime()) ||
    !day.toISOString().startsWith(`${date}T`)
  )
    throw invalid();
  const milliseconds = Date.parse(`${date}T${time}${zone?.toUpperCase()}`);
  // Compare at the server's nanosecond precision, including at the 31-day limit.
  return (
    BigInt(milliseconds) * 1_000_000n +
    BigInt(fraction.slice(0, 9).padEnd(9, "0"))
  );
}

function validInstant(value: string): boolean {
  try {
    exportInstant(value, "settled-until");
    return true;
  } catch {
    return false;
  }
}

function validExportCursor(cursor: unknown): boolean {
  const maxBytes = 8_192;
  if (typeof cursor !== "string" || !cursor || cursor.length > maxBytes)
    return false;
  const bytes = new TextEncoder().encode(cursor);
  return (
    bytes.length <= maxBytes &&
    !/[\p{White_Space}\uFEFF]/u.test(cursor) &&
    !bytes.some((byte) => byte < 0x20 || byte === 0x7f)
  );
}

export function validateExport({
  path,
  query,
}: ExportParameters): ExportPage["format"] {
  requireUuid(path?.org_id, "export path.org_id");
  if (!datasets.includes(path?.dataset))
    throw new TypeError(`export dataset must be one of ${datasets.join(", ")}`);
  const format = query?.format ?? "ndjson";
  if (format !== "csv" && format !== "ndjson")
    throw new TypeError("export format must be csv or ndjson");
  if (query?.group_by != null) {
    if (path.dataset !== "finding_outcomes")
      throw new TypeError(
        "export group_by is only available for finding_outcomes",
      );
    if (!groupings.includes(query.group_by))
      throw new TypeError(
        `export group_by must be one of ${groupings.join(", ")}`,
      );
  }
  if (query?.cursor != null && !validExportCursor(query.cursor))
    throw new TypeError(
      "export cursor must be a nonempty string of at most 8,192 UTF-8 bytes without whitespace or ASCII control characters",
    );
  const from = exportInstant(query?.from, "from");
  const to = exportInstant(query?.to, "to");
  if (from >= to) throw new TypeError("export from must precede to");
  if (to - from > 31n * 86_400_000n * 1_000_000n)
    throw new TypeError("export window must cover at most 31 days");
  return format;
}

/** Splits an already decoded CSV page without treating quoted newlines as record boundaries. */
export const splitCsvHeader = (
  text: string,
): { header: string; body: string } => {
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === '"') quoted = !quoted;
    if (!quoted && (character === "\r" || character === "\n")) {
      const end =
        index + (character === "\r" && text[index + 1] === "\n" ? 2 : 1);
      return { header: text.slice(0, index), body: text.slice(end) };
    }
  }
  return { header: text, body: "" };
};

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
  const versionHeader = headers.get("x-proofline-export-version") ?? "";
  if (
    headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      media ||
    !(versions[dataset] ?? ["1"]).includes(versionHeader) ||
    !settledUntil ||
    !validInstant(settledUntil)
  )
    invalid();
  const version = versionHeader === "2" ? 2 : 1;
  const rowVersion = format === "csv" ? versionHeader : version;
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
    if (rows.some((row) => row.dataset_version !== rowVersion)) invalid();
  } catch {
    invalid();
  }
  return {
    format,
    text,
    rows,
    version,
    settledUntil,
    nextCursor: headers.get("x-proofline-export-next-cursor"),
  };
}

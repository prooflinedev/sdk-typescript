import type { paths } from "./schema.js";
import { ProoflineError } from "./transport.js";

export type ExportParameters =
  paths["/api/v1/organizations/{org_id}/exports/{dataset}"]["get"]["parameters"];
type ExportDataset = ExportParameters["path"]["dataset"];
export interface ExportPage {
  format: "csv" | "ndjson";
  text: string;
  rows: Record<string, unknown>[];
  version: 1 | 2;
  settledUntil: string;
  nextCursor: string | null;
}

// Keyed by every documented dataset, so a contract change fails the type check.
// Version 2 of the finding datasets adds code-lane rows; version 1 stays accepted
// from servers that have not moved to version 2.
const versions = {
  reviews: ["1"],
  finding_outcomes: ["1"],
  finding_validations: ["1", "2"],
  spend: ["1"],
  findings: ["1", "2"],
} satisfies Record<ExportDataset, readonly string[]>;

// RFC3339 only: a calendar date, a time, and an explicit offset. ISO week dates
// (2026-W50-4T00:00:00Z) and other ISO 8601 forms are not accepted here.
const EXPORT_INSTANT =
  /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:([Zz])|([+-])(\d{2}):(\d{2}))?$/;
const MAX_EXPORT_WINDOW_SECONDS = 31 * 86_400;

interface Instant {
  seconds: number;
  fraction: string;
}

function daysInMonth(year: number, month: number): number {
  if (month === 2)
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28;
  return month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31;
}

function exportInstant(value: unknown, name: "from" | "to"): Instant {
  if (typeof value !== "string")
    throw new TypeError(`export ${name} must be an RFC3339 timestamp`);
  const match = EXPORT_INSTANT.exec(value);
  if (!match)
    throw new TypeError(`export ${name} must be an RFC3339 timestamp`);
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > daysInMonth(year, month) ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    throw new TypeError(`export ${name} must be an RFC3339 timestamp`);
  if (!match[8] && !match[9])
    throw new TypeError(`export ${name} must include a timezone`);
  const offsetSign = match[9] === "-" ? -1 : 1;
  const offsetHour = match[9] ? Number(match[10]) : 0;
  const offsetMinute = match[9] ? Number(match[11]) : 0;
  if (offsetHour > 23 || offsetMinute > 59)
    throw new TypeError(`export ${name} must be an RFC3339 timestamp`);
  const utc = new Date(0);
  utc.setUTCFullYear(year, month - 1, day);
  utc.setUTCHours(hour, minute, second, 0);
  return {
    seconds:
      Math.trunc(utc.getTime() / 1000) -
      offsetSign * (offsetHour * 3600 + offsetMinute * 60),
    fraction: (match[7] ?? "").replace(/0+$/, ""),
  };
}

export function exportDataset(value: unknown): ExportDataset {
  if (typeof value !== "string" || !Object.hasOwn(versions, value))
    throw new TypeError("unknown export dataset");
  return value as ExportDataset;
}

export function exportWindow(from: unknown, to: unknown): void {
  const start = exportInstant(from, "from");
  const end = exportInstant(to, "to");
  if (
    end.seconds < start.seconds ||
    (end.seconds === start.seconds && end.fraction <= start.fraction)
  )
    throw new TypeError("export windows must end after they start");
  const span = end.seconds - start.seconds;
  if (
    span > MAX_EXPORT_WINDOW_SECONDS ||
    (span === MAX_EXPORT_WINDOW_SECONDS && end.fraction > start.fraction)
  )
    throw new TypeError("export windows cover at most 31 days");
}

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
  const allowedVersions: readonly string[] = Object.hasOwn(versions, dataset)
    ? versions[dataset as ExportDataset]
    : ["1"];
  if (
    headers.get("content-type")?.split(";")[0]?.trim() !== media ||
    !allowedVersions.includes(version) ||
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

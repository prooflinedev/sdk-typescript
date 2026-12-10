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

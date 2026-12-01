import { readdir, readFile, stat } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import type { UploadCoverageReportsBody } from "./operations.js";

export interface CoverageFile {
  /** Path to the report on disk, absolute or relative to `root`. */
  path: string;
  /** Report name sent to the server. Defaults to `path` relative to `root`. */
  name?: string;
}

export interface CoverageFilesUpload {
  /** The full lowercase 40-character commit the tests ran on. */
  tested_sha: string;
  /** One to 50 report paths, or `{ path, name }` to choose the sent name. */
  files: (string | CoverageFile)[];
  /** Directory that report paths and default names resolve against. Defaults to the working directory. */
  root?: string;
}

export interface CoverageDiscoveryOptions {
  /** Directory to scan. Defaults to the working directory. */
  root?: string;
  /** Additional directory names or relative POSIX paths to skip. */
  exclude?: readonly string[];
  /** Directory depth, counting root as 1. Defaults to 10, at most 32. */
  maxDepth?: number;
}

export interface CoverageDirectoryUpload extends CoverageDiscoveryOptions {
  /** The full lowercase 40-character commit the tests ran on. */
  tested_sha: string;
}

const MAX_REPORTS = 50;
const MAX_BODY_BYTES = 30 * 1024 * 1024;
const EXCLUDED_DIRECTORIES = new Set([
  ".git",
  ".hg",
  ".svn",
  "node_modules",
  ".pnpm-store",
  ".venv",
  "venv",
  "__pycache__",
  "vendor",
]);
const REPORT_FILENAME =
  /^(?:lcov\.info|.+\.lcov(?:\.info)?|cobertura(?:-coverage)?\.xml|coverage\.xml|jacoco(?:TestReport)?\.xml|(?:cover|coverage)\.out|.+\.coverprofile|.+\.cover\.out)$/i;

// Keeps a byte-order mark and refuses invalid UTF-8, so content stays the report text as written.
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function testedSha(sha: string): void {
  if (
    typeof sha !== "string" ||
    sha.length !== 40 ||
    !/^[0-9a-f]{40}$/.test(sha)
  )
    throw new TypeError(
      "tested_sha must be a full 40-character lowercase commit SHA",
    );
}

/** Discovers standard coverage filenames without following symlink entries. */
export async function discoverCoverageFiles(
  options: CoverageDiscoveryOptions = {},
): Promise<string[]> {
  const maxDepth = options.maxDepth ?? 10;
  if (!Number.isInteger(maxDepth) || maxDepth < 1 || maxDepth > 32)
    throw new TypeError("maxDepth must be an integer from 1 to 32");
  if (options.exclude !== undefined && !Array.isArray(options.exclude))
    throw new TypeError("exclude must be an array of relative POSIX paths");
  const exclude = new Set(options.exclude ?? []);
  for (const path of exclude) {
    if (
      typeof path !== "string" ||
      path.includes("\\") ||
      path.includes("\0") ||
      path.split("/")[0]?.includes(":") ||
      path.split("/").some((part) => !part || part === "." || part === "..")
    )
      throw new TypeError(
        "exclude entries must be non-empty relative POSIX paths inside root",
      );
  }
  const root = resolve(options.root ?? ".");
  const files: string[] = [];
  async function walk(directory: string, depth: number): Promise<void> {
    for (const entry of await readdir(resolve(root, directory), {
      withFileTypes: true,
    })) {
      if (entry.isSymbolicLink()) continue;
      const path = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (
          depth < maxDepth &&
          !EXCLUDED_DIRECTORIES.has(entry.name) &&
          !exclude.has(entry.name) &&
          !exclude.has(path)
        )
          await walk(path, depth + 1);
      } else if (
        entry.isFile() &&
        REPORT_FILENAME.test(entry.name) &&
        !exclude.has(path)
      ) {
        files.push(path);
        if (files.length > MAX_REPORTS)
          throw new TypeError(
            `more than ${MAX_REPORTS} coverage reports were discovered; use exclude or uploadCoverageFiles`,
          );
      }
    }
  }
  await walk("", 1);
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Discovers and reads coverage reports into an upload body. */
export async function readCoverageDirectory(
  upload: CoverageDirectoryUpload,
): Promise<UploadCoverageReportsBody> {
  const tested_sha = upload.tested_sha;
  testedSha(tested_sha);
  const root = upload.root;
  if (upload.exclude !== undefined && !Array.isArray(upload.exclude))
    throw new TypeError("exclude must be an array of relative POSIX paths");
  const exclude = upload.exclude ? [...upload.exclude] : undefined;
  const maxDepth = upload.maxDepth;
  const files = await discoverCoverageFiles({
    ...(root === undefined ? {} : { root }),
    ...(exclude === undefined ? {} : { exclude }),
    ...(maxDepth === undefined ? {} : { maxDepth }),
  });
  if (files.length === 0)
    throw new TypeError("no coverage reports found in root");
  return readCoverageFiles({
    tested_sha,
    files,
    ...(root === undefined ? {} : { root }),
  });
}

function reportName(name: string): string {
  const segments = name.split("/");
  if (
    name.includes("\\") ||
    name.includes("\0") ||
    segments[0]?.includes(":") ||
    segments.some(
      (segment) => segment === "" || segment === "." || segment === "..",
    )
  )
    throw new TypeError(
      `coverage report name ${JSON.stringify(name)} must be a relative path inside root`,
    );
  return name;
}

/**
 * Reads coverage reports from disk into an upload body, refusing locally what
 * the server would refuse: a malformed commit SHA, a report count outside
 * 1 to 50, invalid or duplicate names, non-UTF-8 content, or a body over 30 MiB.
 */
export async function readCoverageFiles(
  upload: CoverageFilesUpload,
): Promise<UploadCoverageReportsBody> {
  testedSha(upload.tested_sha);
  if (upload.files.length < 1 || upload.files.length > MAX_REPORTS)
    throw new TypeError(`upload 1 to ${MAX_REPORTS} coverage reports`);
  const root = resolve(upload.root ?? ".");
  const files = upload.files.map((file) => {
    const entry = typeof file === "string" ? { path: file } : file;
    const path = resolve(root, entry.path);
    const name = reportName(
      entry.name ?? relative(root, path).split(sep).join("/"),
    );
    return { path, name };
  });
  const names = new Set(files.map((file) => file.name));
  if (names.size !== files.length)
    throw new TypeError("coverage report names must be unique");
  // Report bytes alone can exceed the body limit; check sizes before reading.
  let bytes = 0;
  for (const file of files) {
    bytes += (await stat(file.path)).size;
    if (bytes > MAX_BODY_BYTES)
      throw new TypeError("coverage reports exceed the 30 MiB upload limit");
  }
  const reports = [];
  for (const file of files) {
    let content: string;
    try {
      content = utf8.decode(await readFile(file.path));
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
      throw new TypeError(`coverage report ${file.name} is not UTF-8 text`);
    }
    reports.push({ name: file.name, content });
  }
  const body = { tested_sha: upload.tested_sha, reports };
  if (Buffer.byteLength(JSON.stringify(body)) > MAX_BODY_BYTES)
    throw new TypeError("coverage reports exceed the 30 MiB upload limit");
  return body;
}

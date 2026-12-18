import { createHash } from "node:crypto";
import { lstat, readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { components } from "./schema.js";

export type CustomerFinding = components["schemas"]["CustomerFinding"];
export type CustomerEvidenceRef = components["schemas"]["CustomerEvidenceRef"];
type ReviewDetail = components["schemas"]["CustomerReviewDetail"];

export type EvidenceLane = "ENV" | "CODE";

export type EvidenceMatchStatus =
  | "MATCHED"
  | "DRIFTED"
  | "MISSING"
  | "UNVERIFIABLE";

export type EvidenceUnverifiableReason =
  | "NO_FILE_DIGEST"
  | "INVALID_FILE_DIGEST"
  | "INVALID_PATH"
  | "SYMLINK_ESCAPE"
  | "NOT_A_FILE"
  | "FILE_TOO_LARGE"
  | "READ_ERROR";

export type EvidenceLineCheck =
  | "IN_RANGE"
  | "OUT_OF_RANGE"
  | "NOT_CITED"
  | "NOT_CHECKED";

export interface VerifyEvidenceOptions {
  /** Workspace directory that `repository_path` values resolve against. Defaults to the working directory. */
  root?: string;
  /** Maximum local file size in bytes to read and hash. Defaults to 16 MiB. */
  maxFileBytes?: number;
}

export interface VerifyFindingEvidenceOptions extends VerifyEvidenceOptions {
  /** Optional assessment identifier to record on verified entries. */
  assessmentId?: string;
  /** Optional assessment lane to record on verified entries. Defaults to `"ENV"`. */
  lane?: EvidenceLane;
}

export interface VerifiedEvidenceRef {
  findingId: string;
  assessmentId: string;
  lane: EvidenceLane;
  severity: string;
  riskDomain: string;
  repositoryPath: string;
  label: string;
  provenanceStatus: string;
  commitSha: string | null;
  startLine: number | null;
  endLine: number | null;
  status: EvidenceMatchStatus;
  unverifiableReason: EvidenceUnverifiableReason | null;
  lineCheck: EvidenceLineCheck;
  localLineCount: number | null;
  expectedSha256: string | null;
  actualSha256: string | null;
}

export interface EvidenceVerificationSummary {
  total: number;
  matched: number;
  drifted: number;
  missing: number;
  unverifiable: number;
  lineOutOfRange: number;
  skippedNonRepositoryFileRefs: number;
}

export interface EvidenceVerificationReport {
  root: string;
  reviewId: string | null;
  headCommitSha: string | null;
  refs: VerifiedEvidenceRef[];
  summary: EvidenceVerificationSummary;
}

export interface ReviewEvidenceSource {
  review: ReviewDetail | null;
}

const DEFAULT_MAX_FILE_BYTES = 16 * 1024 * 1024;
const SHA256_HEX = /^[0-9a-f]{64}$/i;

type LocalFileState =
  | {
      kind: "file";
      sha256: string;
      lineCount: number;
    }
  | {
      kind: "missing";
    }
  | {
      kind: "unverifiable";
      reason: EvidenceUnverifiableReason;
    };

function isRelativeRepositoryPath(value: string): boolean {
  if (!value || value.includes("\\") || value.includes("\0")) return false;
  const segments = value.split("/");
  if (segments[0]?.includes(":")) return false;
  return !segments.some(
    (segment) => segment === "" || segment === "." || segment === "..",
  );
}

function isInsideRoot(realRoot: string, candidate: string): boolean {
  const rel = relative(realRoot, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function countLines(bytes: Buffer): number {
  if (bytes.length === 0) return 0;
  let count = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0x0a) count += 1;
  }
  return bytes[bytes.length - 1] === 0x0a ? count : count + 1;
}

function checkLineRange(
  startLine: number | null,
  endLine: number | null,
  localLineCount: number | null,
): EvidenceLineCheck {
  if (startLine === null && endLine === null) return "NOT_CITED";
  if (localLineCount === null) return "NOT_CHECKED";
  if (
    startLine === null ||
    !Number.isSafeInteger(startLine) ||
    startLine < 1 ||
    startLine > localLineCount
  )
    return "OUT_OF_RANGE";
  if (endLine !== null) {
    if (
      !Number.isSafeInteger(endLine) ||
      endLine < startLine ||
      endLine > localLineCount
    )
      return "OUT_OF_RANGE";
  }
  return "IN_RANGE";
}

function validateMaxFileBytes(value: number | undefined): number {
  const limit = value ?? DEFAULT_MAX_FILE_BYTES;
  if (!Number.isSafeInteger(limit) || limit <= 0)
    throw new TypeError("maxFileBytes must be a positive integer");
  return limit;
}

function errnoCode(error: unknown): string | undefined {
  return error !== null &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

async function inspectLocalFile(
  realRoot: string,
  repositoryPath: string,
  maxFileBytes: number,
  cache: Map<string, LocalFileState>,
): Promise<LocalFileState> {
  const cached = cache.get(repositoryPath);
  if (cached !== undefined) return cached;

  let state: LocalFileState;
  if (!isRelativeRepositoryPath(repositoryPath)) {
    state = { kind: "unverifiable", reason: "INVALID_PATH" };
  } else {
    const candidate = resolve(realRoot, repositoryPath);
    if (!isInsideRoot(realRoot, candidate)) {
      state = { kind: "unverifiable", reason: "INVALID_PATH" };
    } else {
      try {
        const linkStats = await lstat(candidate);
        const resolvedTarget = await realpath(candidate);
        if (!isInsideRoot(realRoot, resolvedTarget)) {
          state = { kind: "unverifiable", reason: "SYMLINK_ESCAPE" };
        } else {
          const stats = linkStats.isSymbolicLink()
            ? await lstat(resolvedTarget)
            : linkStats;
          if (!stats.isFile()) {
            state = { kind: "unverifiable", reason: "NOT_A_FILE" };
          } else if (stats.size > maxFileBytes) {
            state = { kind: "unverifiable", reason: "FILE_TOO_LARGE" };
          } else {
            const bytes = await readFile(resolvedTarget);
            if (bytes.byteLength > maxFileBytes) {
              state = { kind: "unverifiable", reason: "FILE_TOO_LARGE" };
            } else {
              const sha256 = createHash("sha256").update(bytes).digest("hex");
              state = {
                kind: "file",
                sha256,
                lineCount: countLines(bytes),
              };
            }
          }
        }
      } catch (error) {
        const code = errnoCode(error);
        if (code === "ENOENT" || code === "ENOTDIR") {
          state = { kind: "missing" };
        } else {
          state = { kind: "unverifiable", reason: "READ_ERROR" };
        }
      }
    }
  }

  cache.set(repositoryPath, state);
  return state;
}

interface ScopedFinding {
  finding: CustomerFinding;
  assessmentId: string;
  lane: EvidenceLane;
}

async function verifyFindings(
  items: ScopedFinding[],
  options: VerifyEvidenceOptions,
  reviewId: string | null,
  headCommitSha: string | null,
): Promise<EvidenceVerificationReport> {
  const maxFileBytes = validateMaxFileBytes(options.maxFileBytes);
  const realRoot = await realpath(resolve(options.root ?? "."));
  const cache = new Map<string, LocalFileState>();
  const refs: VerifiedEvidenceRef[] = [];
  const summary: EvidenceVerificationSummary = {
    total: 0,
    matched: 0,
    drifted: 0,
    missing: 0,
    unverifiable: 0,
    lineOutOfRange: 0,
    skippedNonRepositoryFileRefs: 0,
  };

  for (const { finding, assessmentId, lane } of items) {
    for (const ref of finding.evidence_refs) {
      if (ref.kind !== "repository_file") {
        summary.skippedNonRepositoryFileRefs += 1;
        continue;
      }

      const repositoryPath = ref.repository_path ?? "";
      const startLine = ref.start_line ?? null;
      const endLine = ref.end_line ?? null;
      const rawDigest = ref.file_sha256 ?? null;
      const expectedSha256 =
        rawDigest !== null && SHA256_HEX.test(rawDigest)
          ? rawDigest.toLowerCase()
          : null;

      let status: EvidenceMatchStatus;
      let unverifiableReason: EvidenceUnverifiableReason | null = null;
      let localLineCount: number | null = null;
      let actualSha256: string | null = null;

      const local = await inspectLocalFile(
        realRoot,
        repositoryPath,
        maxFileBytes,
        cache,
      );

      if (local.kind === "unverifiable") {
        status = "UNVERIFIABLE";
        unverifiableReason = local.reason;
      } else if (local.kind === "missing") {
        status = "MISSING";
      } else {
        localLineCount = local.lineCount;
        actualSha256 = local.sha256;
        if (rawDigest === null || rawDigest === "") {
          status = "UNVERIFIABLE";
          unverifiableReason = "NO_FILE_DIGEST";
        } else if (expectedSha256 === null) {
          status = "UNVERIFIABLE";
          unverifiableReason = "INVALID_FILE_DIGEST";
        } else if (local.sha256 === expectedSha256) {
          status = "MATCHED";
        } else {
          status = "DRIFTED";
        }
      }

      const lineCheck = checkLineRange(startLine, endLine, localLineCount);
      summary.total += 1;
      if (status === "MATCHED") summary.matched += 1;
      else if (status === "DRIFTED") summary.drifted += 1;
      else if (status === "MISSING") summary.missing += 1;
      else summary.unverifiable += 1;
      if (lineCheck === "OUT_OF_RANGE") summary.lineOutOfRange += 1;

      refs.push({
        findingId: finding.id,
        assessmentId,
        lane,
        severity: finding.severity,
        riskDomain: finding.risk_domain,
        repositoryPath,
        label: ref.label,
        provenanceStatus: ref.provenance_status,
        commitSha: ref.commit_sha ?? null,
        startLine,
        endLine,
        status,
        unverifiableReason,
        lineCheck,
        localLineCount,
        expectedSha256,
        actualSha256,
      });
    }
  }

  return {
    root: realRoot,
    reviewId,
    headCommitSha,
    refs,
    summary,
  };
}

/**
 * Verifies every `repository_file` evidence reference on a single finding against
 * the local working tree using the server-recorded `file_sha256` digest and cited
 * line bounds. Matching evidence confirms only that the local file bytes still match
 * what Proofline read; it does not resolve findings or establish deployment permission.
 */
export async function verifyFindingEvidence(
  finding: CustomerFinding,
  options: VerifyFindingEvidenceOptions = {},
): Promise<EvidenceVerificationReport> {
  return verifyFindings(
    [
      {
        finding,
        assessmentId: options.assessmentId ?? "",
        lane: options.lane ?? "ENV",
      },
    ],
    options,
    null,
    null,
  );
}

function isOutcomeSource(
  source: ReviewDetail | ReviewEvidenceSource,
): source is ReviewEvidenceSource {
  return "review" in source && !("assessments" in source);
}

/**
 * Verifies every `repository_file` evidence reference across a `Review` or
 * `ReviewOutcome` (covering both environment and code assessments) against the
 * local checkout. Untrusted paths that escape `root` (including via symlinks) are
 * refused as `UNVERIFIABLE` without reading outside `root`.
 *
 * Matching evidence confirms only that the working tree still matches the file bytes
 * Proofline recorded; it does not resolve findings or establish deployment permission.
 */
export async function verifyReviewEvidence(
  source: ReviewDetail | ReviewEvidenceSource,
  options: VerifyEvidenceOptions = {},
): Promise<EvidenceVerificationReport> {
  const review = isOutcomeSource(source) ? source.review : source;
  if (review === null) {
    return verifyFindings([], options, null, null);
  }
  const scoped: ScopedFinding[] = [];
  for (const assessment of review.assessments) {
    for (const finding of assessment.findings) {
      scoped.push({ finding, assessmentId: assessment.id, lane: "ENV" });
    }
  }
  if (review.code_assessment) {
    for (const finding of review.code_assessment.findings) {
      scoped.push({
        finding,
        assessmentId: review.code_assessment.id,
        lane: "CODE",
      });
    }
  }
  return verifyFindings(
    scoped,
    options,
    review.id,
    review.head_commit_sha ?? null,
  );
}

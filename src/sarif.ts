import {
  checkedWithoutReceipt,
  environmentFindings,
  FINDING_WITHHELD,
  findingWithheld,
  validEnvironmentFindings,
} from "./environment-checks.js";
import type { components } from "./schema.js";
import { SDK_VERSION } from "./transport.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Assessment = components["schemas"]["CustomerAssessment"];
type CodeAssessment = components["schemas"]["CustomerCodeAssessment"];
type Finding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];
type EnvironmentCoverage = components["schemas"]["EnvironmentCoverage"];

const SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";

// The domains-v5 public catalog, matching prooflinedev/cli/src/sarif.rs.
const DOMAINS = [
  "artifact_identity",
  "deployment_workflow",
  "runtime_configuration",
  "network_reachability",
  "iam_permissions",
  "datastore_compatibility",
  "resource_capacity",
  "rollout_topology",
  "runtime_architecture",
  "environment_binding",
  "dependency_reachability",
  "data_integrity",
  "external_side_effects",
  "application_security",
  "scalability",
  "availability_resilience",
  "observability",
  "source_coverage",
] as const;

// Baseline, quality, and deterministic CODE categories in the exact order of
// prooflinedev/cli/src/sarif.rs so ruleIndex values stay aligned with the CLI.
const CODE_DOMAINS = [
  "logic",
  "edge_case",
  "error_handling",
  "state_transition",
  "concurrency",
  "resource_lifecycle",
  "credential_exposure",
  "authorization",
  "injection",
  "test_quality",
  "api_contract",
  "prompt_instruction",
  "doc_drift",
  "ci_workflow",
  "performance",
  "maintainability",
  "test_marker",
  "removed_assertion",
  "debug_residue",
  "committed_secret",
  "architecture_rule",
  "deleted_test",
  "duplicate_logic",
  "license_policy",
  "migration_compatibility",
  "removed_import",
  "repository_rule",
  "stale_doc_comment",
  "workflow_injection",
] as const;

const DOMAIN_INDEX = new Map<string, number>(
  DOMAINS.map((domain, index) => [domain, index]),
);
const CODE_DOMAIN_INDEX = new Map<string, number>(
  CODE_DOMAINS.map((domain, index) => [domain, index]),
);

const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);
const KNOWN_ASSESSMENTS = new Set([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "INCOMPLETE",
  "FAILED",
  "STOPPED",
  "SUPERSEDED",
  "EXCLUDED",
]);
const KNOWN_CODE_STATUSES = new Set([
  "PENDING",
  "RUNNING",
  "COMPLETED",
  "INCOMPLETE",
  "EXCLUDED",
]);
const KNOWN_COVERAGE = new Set<EnvironmentCoverage>([
  "CHECKED",
  "NOT_CHECKED",
  "UNKNOWN",
]);
const WITHHELD_MARKER = "[withheld: environment value]";
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_SHA_RE = /^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/;
const HEX_DIGITS = "0123456789ABCDEF";
const UTF8 = new TextEncoder();

export type SarifLocationStatus =
  | "LOCATED"
  | "NO_VERIFIED_REVIEWED_LOCATION"
  | "NON_CODE_REFERENCE"
  | "COMPANION_REPOSITORY"
  | "UNVERIFIED_PROVENANCE"
  | "COMMIT_UNAVAILABLE"
  | "INVALID_COMMIT"
  | "DIFFERENT_COMMIT"
  | "INVALID_PATH"
  | "INVALID_REGION";

export interface SarifOptions {
  /** Confirm the supplied review matches the review ID the caller requested. */
  requestedReviewId?: string;
  /** Organization ID to record in `runs[0].properties.organizationId`. */
  organizationId?: string;
  /** Review URL to record in `runs[0].properties.reviewUrl`. */
  reviewUrl?: string;
  /** Override `tool.driver.version` (defaults to the SDK package version). */
  toolVersion?: string;
}

type SarifLevel = "error" | "warning" | "note";
type TerminalOutcome = "COMPLETED" | "INCOMPLETE" | "FAILED" | "STOPPED";

interface SarifMessage {
  text: string;
}

interface SarifNotification {
  level: SarifLevel;
  message: SarifMessage;
  properties: {
    assessmentId?: string;
    reasonCode: string;
  };
}

interface SarifLocation {
  physicalLocation: {
    artifactLocation: {
      uri: string;
      uriBaseId: "%SRCROOT%";
    };
    region: {
      startLine: number;
      endLine: number;
    };
  };
}

interface SarifEvidenceProperties {
  kind: string;
  provenanceStatus: string | null;
  commitSha: string | null;
  companionRepository: string | null;
  repositoryPath: string | null;
  startLine: number | null;
  endLine: number | null;
  locationStatus: SarifLocationStatus;
}

interface SarifResult {
  ruleId: string;
  ruleIndex: number;
  level: SarifLevel;
  message: SarifMessage;
  locations: SarifLocation[];
  partialFingerprints?: {
    "prooflineFinding/v1": string;
  };
  relatedLocations?: SarifLocation[];
  properties: {
    findingId: string;
    assessmentId: string;
    lane: "ENV" | "CODE";
    environment?: string;
    lifecycleState: string;
    locationStatus: "LOCATED" | "NO_VERIFIED_REVIEWED_LOCATION";
    remediation?: string;
    evidenceReferences: SarifEvidenceProperties[];
  };
}

interface SarifAssessmentProperties {
  id: string;
  environment: string;
  status: string;
  gapReasons: string[];
}

interface SarifCodeAssessmentProperties {
  id: string;
  status: string;
  baseCommitSha: string;
  headCommitSha: string;
  gapReasons: string[];
}

export interface SarifReport {
  $schema: typeof SCHEMA;
  version: "2.1.0";
  runs: [
    {
      tool: {
        driver: {
          name: "Proofline";
          version: string;
          rules: { id: string }[];
        };
      };
      invocations: [
        {
          executionSuccessful: boolean;
          toolExecutionNotifications: SarifNotification[];
        },
      ];
      results: SarifResult[];
      properties: {
        reviewId: string;
        organizationId?: string;
        reviewUrl?: string;
        headCommitSha: string;
        repository: string | null;
        pullRequestNumber: number | null;
        runNumber: number | null;
        reviewStatus: string;
        outcome: TerminalOutcome | null;
        environmentCoverage: EnvironmentCoverage;
        assessmentCount: number;
        assessments: SarifAssessmentProperties[];
        codeAssessment?: SarifCodeAssessmentProperties;
      };
    },
  ];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function optionalTexts(value: unknown): value is string[] | null | undefined {
  return (
    value === undefined ||
    value === null ||
    (Array.isArray(value) &&
      value.every((item: unknown) => typeof item === "string"))
  );
}

function optionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function oneLine(raw: unknown): string {
  const input = typeof raw === "string" ? raw : String(raw);
  let out = "";
  for (const ch of input) {
    const code = ch.codePointAt(0);
    if (code === undefined || code === 0x0a || code === 0x0d || code === 0x09) {
      out += " ";
    } else if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      out += "\uFFFD";
    } else {
      out += ch;
    }
  }
  return out.replace(/ +/g, " ").trim();
}

function isFullHexSha(value: unknown): value is string {
  return typeof value === "string" && HEX_SHA_RE.test(value);
}

function isPositiveUint32(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= 0xffff_ffff
  );
}

// SARIF 2.1.0 §§3.11.5-6 interpret braces and bracket links even inside
// plain message.text. Escape them once, matching CLI Message::literal.
function literalMessage(raw: string): SarifMessage {
  let text = "";
  for (const ch of raw) {
    if (ch === "{") text += "{{";
    else if (ch === "}") text += "}}";
    else if (ch === "\\" || ch === "[" || ch === "]") text += `\\${ch}`;
    else text += ch;
  }
  return { text };
}

function isForbiddenPathChar(codePoint: number): boolean {
  // Unicode Cc (C0 + DEL + C1 controls), lone UTF-16 surrogates, path
  // separators/colons, and bidi controls.
  if (
    codePoint <= 0x1f ||
    (codePoint >= 0x7f && codePoint <= 0x9f) ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff) ||
    codePoint === 0x5c || // '\'
    codePoint === 0x3a || // ':'
    codePoint === 0x200e ||
    codePoint === 0x200f ||
    (codePoint >= 0x202a && codePoint <= 0x202e) ||
    (codePoint >= 0x2066 && codePoint <= 0x2069)
  ) {
    return true;
  }
  return false;
}

function validPath(path: string): boolean {
  if (!path) return false;
  for (const part of path.split("/")) {
    if (part === "" || part === "." || part === "..") return false;
  }
  for (const ch of path) {
    const code = ch.codePointAt(0);
    if (code === undefined || isForbiddenPathChar(code)) return false;
  }
  return true;
}

// RFC 3986 unreserved characters plus '/', matching CLI path_uri byte for byte.
function pathUri(path: string): string {
  const bytes = UTF8.encode(path);
  let uri = "";
  for (const byte of bytes) {
    const isUnreserved =
      (byte >= 0x30 && byte <= 0x39) || // 0-9
      (byte >= 0x41 && byte <= 0x5a) || // A-Z
      (byte >= 0x61 && byte <= 0x7a) || // a-z
      byte === 0x2d || // -
      byte === 0x2e || // .
      byte === 0x5f || // _
      byte === 0x7e || // ~
      byte === 0x2f; // /
    if (isUnreserved) {
      uri += String.fromCharCode(byte);
    } else {
      uri += `%${HEX_DIGITS[byte >> 4]}${HEX_DIGITS[byte & 0x0f]}`;
    }
  }
  return uri;
}

function sameSha(recorded: unknown, actual: string): boolean {
  if (recorded === null || recorded === undefined) return true;
  return (
    typeof recorded === "string" &&
    recorded.toLowerCase() === actual.toLowerCase()
  );
}

function hasValidCodeFindingShape(value: unknown): value is Finding {
  return (
    isObject(value) &&
    typeof value.id === "string" &&
    UUID_RE.test(value.id) &&
    typeof value.severity === "string" &&
    typeof value.risk_domain === "string" &&
    typeof value.claim === "string" &&
    typeof value.impact === "string" &&
    typeof value.lifecycle_state === "string" &&
    Array.isArray(value.evidence_refs)
  );
}

function usableCodeAssessment(review: Review): CodeAssessment | null {
  const code = review.code_assessment;
  if (
    !isObject(code) ||
    typeof code.id !== "string" ||
    !UUID_RE.test(code.id) ||
    typeof code.base_commit_sha !== "string" ||
    !code.base_commit_sha ||
    typeof code.head_commit_sha !== "string" ||
    !code.head_commit_sha ||
    !Array.isArray(code.findings) ||
    code.findings.some((finding) => !hasValidCodeFindingShape(finding)) ||
    typeof code.status !== "string" ||
    !KNOWN_CODE_STATUSES.has(code.status) ||
    !optionalString(code.incompleteness_kind) ||
    !optionalTexts(code.reason_codes)
  ) {
    return null;
  }
  if (
    !sameSha(review.head_commit_sha, code.head_commit_sha) ||
    !sameSha(review.base_commit_sha, code.base_commit_sha) ||
    code.findings.some((finding) => finding.risk_domain === WITHHELD_MARKER)
  ) {
    return null;
  }
  return code;
}

function codeUnavailable(review: Review, code: CodeAssessment | null): boolean {
  return (
    code === null &&
    (review.code_assessment != null ||
      (review.assessment_count === 0 && review.assessments.length === 0))
  );
}

function codeGap(code: CodeAssessment): string[] | null {
  const reasons = [...(code.reason_codes ?? [])];
  if (code.incompleteness_kind) reasons.push(code.incompleteness_kind);
  if (reasons.length === 0 && code.status !== "COMPLETED") {
    reasons.push("CODE_ASSESSMENT_STATE_UNAVAILABLE");
  }
  return reasons.length > 0 ? reasons : null;
}

function assessmentGap(
  review: Review,
  assessment: Assessment,
): string[] | null {
  const checks = assessment.checks;
  const withheld = findingWithheld(review, assessment);
  const checkGap =
    !checkedWithoutReceipt(review, assessment) &&
    (!isObject(checks) ||
      typeof checks.receipt_recorded !== "boolean" ||
      typeof checks.status !== "string" ||
      !Array.isArray(checks.families) ||
      !checks.receipt_recorded ||
      !COMPLETE_CHECKS.has(checks.status) ||
      checks.families.some(
        (check) =>
          !isObject(check) ||
          typeof check.outcome !== "string" ||
          typeof check.lifecycle !== "string" ||
          !COMPLETE_CHECKS.has(check.outcome) ||
          !COMPLETE_LIFECYCLES.has(check.lifecycle),
      ));
  const reasons = [...(assessment.reason_codes ?? [])];
  const complete =
    assessment.status === "COMPLETED" &&
    !checkGap &&
    !withheld &&
    reasons.length === 0 &&
    !assessment.release_evidence_gap &&
    !assessment.incompleteness_kind;
  if (complete) return null;
  if (assessment.incompleteness_kind)
    reasons.push(assessment.incompleteness_kind);
  if (assessment.release_evidence_gap)
    reasons.push(assessment.release_evidence_gap);
  if (checkGap) {
    reasons.push(
      isObject(checks) && checks.receipt_recorded === true
        ? "CHECKS_UNRESOLVED"
        : "CHECK_RECEIPT_ABSENT",
    );
  }
  if (withheld) reasons.push(FINDING_WITHHELD);
  if (reasons.length === 0) {
    reasons.push(
      KNOWN_ASSESSMENTS.has(assessment.status)
        ? "ASSESSMENT_RESULT_UNAVAILABLE"
        : "UNKNOWN_ASSESSMENT_STATUS",
    );
  }
  return reasons;
}

function reviewTerminal(
  review: Review,
  code: CodeAssessment | null,
): TerminalOutcome | null {
  if (review.status === "PENDING" || review.status === "RUNNING") return null;
  if (review.status === "FAILED") return "FAILED";
  if (review.status === "STOPPED" || review.status === "SUPERSEDED")
    return "STOPPED";
  if (
    review.status === "COMPLETED" &&
    review.assessment_count === review.assessments.length
  ) {
    const complete =
      review.assessments.length === 0
        ? code !== null && codeGap(code) === null
        : review.assessments.every(
            (assessment) => assessmentGap(review, assessment) === null,
          );
    return complete ? "COMPLETED" : "INCOMPLETE";
  }
  return "INCOMPLETE";
}

function validateOptions(options: SarifOptions | undefined): void {
  if (options === undefined) return;
  if (!isObject(options)) {
    throw new TypeError("options must be an object");
  }
  if (
    options.requestedReviewId !== undefined &&
    typeof options.requestedReviewId !== "string"
  ) {
    throw new TypeError("options.requestedReviewId must be a string");
  }
  if (
    options.organizationId !== undefined &&
    typeof options.organizationId !== "string"
  ) {
    throw new TypeError("options.organizationId must be a string");
  }
  if (
    options.reviewUrl !== undefined &&
    typeof options.reviewUrl !== "string"
  ) {
    throw new TypeError("options.reviewUrl must be a string");
  }
  if (
    options.toolVersion !== undefined &&
    (typeof options.toolVersion !== "string" ||
      options.toolVersion.length === 0)
  ) {
    throw new TypeError("options.toolVersion must be a nonempty string");
  }
}

function validateAssessments(review: Review): void {
  for (const assessment of review.assessments) {
    if (
      !isObject(assessment) ||
      typeof assessment.id !== "string" ||
      typeof assessment.status !== "string" ||
      !Array.isArray(assessment.findings) ||
      !optionalTexts(assessment.reason_codes) ||
      !optionalString(assessment.incompleteness_kind) ||
      !optionalString(assessment.release_evidence_gap)
    ) {
      throw new TypeError(
        `review ${oneLine(review.id)} contains a malformed assessment; SARIF export refused`,
      );
    }
  }
}

function validateSubject(review: Review, options?: SarifOptions): string {
  validateOptions(options);
  if (!isObject(review)) {
    throw new TypeError("renderReviewSarif requires a review object");
  }
  if (typeof review.id !== "string" || !review.id) {
    throw new TypeError("review must include an id string");
  }
  if (
    options?.requestedReviewId !== undefined &&
    review.id.toLowerCase() !== options.requestedReviewId.toLowerCase()
  ) {
    throw new TypeError(
      `requested review ${oneLine(options.requestedReviewId)}, but the server returned review ${oneLine(review.id)}; SARIF export refused`,
    );
  }
  if (review.kind !== "PULL_REQUEST") {
    throw new TypeError(
      `review ${oneLine(review.id)} has kind ${oneLine(review.kind)}; SARIF export requires a retained pull-request review`,
    );
  }
  if (!isFullHexSha(review.head_commit_sha)) {
    throw new TypeError(
      `review ${oneLine(review.id)} does not record a full commit SHA; SARIF export requires an immutable pull-request head`,
    );
  }
  if (typeof review.status !== "string" || !review.status) {
    throw new TypeError(
      `review ${oneLine(review.id)} does not record a status`,
    );
  }
  if (
    !Number.isSafeInteger(review.assessment_count) ||
    review.assessment_count < 0 ||
    !Array.isArray(review.assessments)
  ) {
    throw new TypeError(
      `review ${oneLine(review.id)} does not record a valid assessment list`,
    );
  }
  validateAssessments(review);
  if (!validEnvironmentFindings(review.investigation_findings)) {
    throw new TypeError(
      `review ${oneLine(review.id)} contains a malformed environment finding; SARIF export refused`,
    );
  }
  return review.head_commit_sha.toLowerCase();
}

function classifyEvidence(
  reference: EvidenceRef,
  head: string,
):
  | { ok: true; path: string; startLine: number; endLine: number }
  | { ok: false; status: SarifLocationStatus } {
  if (
    reference.kind === "companion_repository_file" ||
    (reference.companion_repository !== null &&
      reference.companion_repository !== undefined)
  ) {
    return { ok: false, status: "COMPANION_REPOSITORY" };
  }
  if (reference.kind !== "repository_file") {
    return { ok: false, status: "NON_CODE_REFERENCE" };
  }
  if (reference.provenance_status !== "VERIFIED_REPOSITORY_READ") {
    return { ok: false, status: "UNVERIFIED_PROVENANCE" };
  }
  if (typeof reference.commit_sha !== "string") {
    return { ok: false, status: "COMMIT_UNAVAILABLE" };
  }
  if (!isFullHexSha(reference.commit_sha)) {
    return { ok: false, status: "INVALID_COMMIT" };
  }
  if (reference.commit_sha.toLowerCase() !== head) {
    return { ok: false, status: "DIFFERENT_COMMIT" };
  }
  if (
    typeof reference.repository_path !== "string" ||
    !validPath(reference.repository_path)
  ) {
    return { ok: false, status: "INVALID_PATH" };
  }
  if (!isPositiveUint32(reference.start_line)) {
    return { ok: false, status: "INVALID_REGION" };
  }
  const endLine =
    reference.end_line === null || reference.end_line === undefined
      ? reference.start_line
      : reference.end_line;
  if (!isPositiveUint32(endLine) || endLine < reference.start_line) {
    return { ok: false, status: "INVALID_REGION" };
  }
  return {
    ok: true,
    path: reference.repository_path,
    startLine: reference.start_line,
    endLine,
  };
}

function mapSeverity(finding: Finding): SarifLevel {
  if (finding.severity === "CRITICAL" || finding.severity === "SERIOUS")
    return "error";
  if (finding.severity === "WARNING") return "warning";
  if (finding.severity === "NOTE") return "note";
  throw new TypeError(
    `finding ${finding.id} has unsupported severity ${oneLine(finding.severity)}; SARIF export refused`,
  );
}

type FindingSource =
  | { lane: "ENV"; assessmentId: string; environment: string }
  | { lane: "CODE"; assessmentId: string };

function buildFindingResult(
  finding: Finding,
  source: FindingSource,
  head: string,
): SarifResult {
  if (!isObject(finding) || typeof finding.id !== "string") {
    throw new TypeError(
      "review contains a malformed finding; SARIF export refused",
    );
  }
  const level = mapSeverity(finding);
  const domainMap = source.lane === "ENV" ? DOMAIN_INDEX : CODE_DOMAIN_INDEX;
  const domainIndex = domainMap.get(finding.risk_domain);
  if (domainIndex === undefined) {
    throw new TypeError(
      `finding ${finding.id} has unsupported risk domain ${oneLine(finding.risk_domain)}; SARIF export refused`,
    );
  }
  const ruleId =
    source.lane === "ENV" ? DOMAINS[domainIndex] : CODE_DOMAINS[domainIndex];
  const ruleIndex =
    source.lane === "ENV" ? domainIndex : DOMAINS.length + domainIndex;

  if (ruleId === undefined) {
    throw new TypeError(
      `finding ${finding.id} has unsupported risk domain ${oneLine(finding.risk_domain)}; SARIF export refused`,
    );
  }

  const allLocations: SarifLocation[] = [];
  const seenLocations = new Set<string>();
  const evidenceRefs = Array.isArray(finding.evidence_refs)
    ? finding.evidence_refs
    : [];
  const evidenceReferences: SarifEvidenceProperties[] = [];

  for (const reference of evidenceRefs) {
    if (!isObject(reference) || typeof reference.kind !== "string") continue;
    const classified = classifyEvidence(reference, head);
    let locationStatus: SarifLocationStatus;
    if (classified.ok) {
      const key = `${classified.path}\0${classified.startLine}\0${classified.endLine}`;
      if (!seenLocations.has(key)) {
        seenLocations.add(key);
        allLocations.push({
          physicalLocation: {
            artifactLocation: {
              uri: pathUri(classified.path),
              uriBaseId: "%SRCROOT%",
            },
            region: {
              startLine: classified.startLine,
              endLine: classified.endLine,
            },
          },
        });
      }
      locationStatus = "LOCATED";
    } else {
      locationStatus = classified.status;
    }
    evidenceReferences.push({
      kind: reference.kind,
      provenanceStatus:
        typeof reference.provenance_status === "string"
          ? reference.provenance_status
          : null,
      commitSha:
        typeof reference.commit_sha === "string" ? reference.commit_sha : null,
      companionRepository:
        typeof reference.companion_repository === "string"
          ? reference.companion_repository
          : null,
      repositoryPath:
        typeof reference.repository_path === "string"
          ? reference.repository_path
          : null,
      startLine:
        typeof reference.start_line === "number" &&
        Number.isSafeInteger(reference.start_line)
          ? reference.start_line
          : null,
      endLine:
        typeof reference.end_line === "number" &&
        Number.isSafeInteger(reference.end_line)
          ? reference.end_line
          : null,
      locationStatus,
    });
  }

  const primaryLocations = allLocations.slice(0, 1);
  const relatedLocations = allLocations.slice(1);
  const locationStatus =
    primaryLocations.length > 0 ? "LOCATED" : "NO_VERIFIED_REVIEWED_LOCATION";

  const claim = typeof finding.claim === "string" ? finding.claim : "";
  const impact = typeof finding.impact === "string" ? finding.impact : "";
  const rawMessage =
    source.lane === "CODE"
      ? `Code-only finding\n\n${claim}\n\n${impact}`
      : `${claim}\n\n${impact}`;

  const properties: SarifResult["properties"] = {
    findingId: finding.id,
    assessmentId: source.assessmentId,
    lane: source.lane,
    ...(source.lane === "ENV" ? { environment: source.environment } : {}),
    lifecycleState:
      typeof finding.lifecycle_state === "string"
        ? finding.lifecycle_state
        : "",
    locationStatus,
    ...(typeof finding.remediation === "string"
      ? { remediation: finding.remediation }
      : {}),
    evidenceReferences,
  };

  const result: SarifResult = {
    ruleId,
    ruleIndex,
    level,
    message: literalMessage(rawMessage),
    locations: primaryLocations,
    properties,
  };

  if (
    typeof finding.finding_fingerprint === "string" &&
    finding.finding_fingerprint.length > 0
  ) {
    result.partialFingerprints = {
      "prooflineFinding/v1": finding.finding_fingerprint,
    };
  }
  if (relatedLocations.length > 0) {
    result.relatedLocations = relatedLocations;
  }
  return result;
}

/**
 * Projects one retained pull-request review into a read-only SARIF 2.1.0 report
 * matching `proofline findings --sarif` in `prooflinedev/cli`.
 *
 * A primary or related SARIF location is emitted only for an evidence reference
 * with `kind: "repository_file"`, `provenance_status: "VERIFIED_REPOSITORY_READ"`,
 * a valid repository-relative path and line region, and a `commit_sha` matching
 * the review's `head_commit_sha`. Mismatched, companion, and unverified references
 * remain in `properties.evidenceReferences` with their `locationStatus`.
 */
export function renderReviewSarif(
  review: Review,
  options?: SarifOptions,
): SarifReport {
  const head = validateSubject(review, options);
  const code = usableCodeAssessment(review);
  const state = reviewTerminal(review, code);
  const results: SarifResult[] = [];
  const notifications: SarifNotification[] = [];
  const assessments: SarifAssessmentProperties[] = [];

  let codeAssessmentProps: SarifCodeAssessmentProperties | undefined;
  if (code !== null) {
    for (const finding of code.findings) {
      results.push(
        buildFindingResult(
          finding,
          { lane: "CODE", assessmentId: code.id },
          head,
        ),
      );
    }
    const reasons = codeGap(code) ?? [];
    for (const reason of reasons) {
      notifications.push({
        level: "error",
        message: literalMessage(`Code-only: ${reason}`),
        properties: {
          assessmentId: code.id,
          reasonCode: reason,
        },
      });
    }
    codeAssessmentProps = {
      id: code.id,
      status: code.status,
      baseCommitSha: code.base_commit_sha,
      headCommitSha: code.head_commit_sha,
      gapReasons: reasons,
    };
  }

  for (const assessment of review.assessments) {
    const envName =
      typeof assessment.environment_display_name === "string"
        ? assessment.environment_display_name
        : "";
    for (const finding of assessment.findings) {
      results.push(
        buildFindingResult(
          finding,
          {
            lane: "ENV",
            assessmentId: assessment.id,
            environment: envName,
          },
          head,
        ),
      );
    }
    const uniqueReasons = Array.from(
      new Set(assessmentGap(review, assessment) ?? []),
    ).sort();
    for (const reason of uniqueReasons) {
      notifications.push({
        level: "error",
        message: literalMessage(`${envName}: ${reason}`),
        properties: {
          assessmentId: assessment.id,
          reasonCode: reason,
        },
      });
    }
    // A result needs a severity and a rule, which an environment finding has
    // not. Naming each one keeps the export from reading as clean.
    for (const finding of environmentFindings(review)) {
      if (finding.assessment_id !== assessment.id) continue;
      notifications.push({
        level: "warning",
        message: literalMessage(
          `${envName}: environment finding not in the results: ${finding.title}`,
        ),
        properties: {
          assessmentId: assessment.id,
          reasonCode: "ENVIRONMENT_FINDING_NOT_EXPORTED",
        },
      });
    }
    assessments.push({
      id: assessment.id,
      environment: envName,
      status: assessment.status,
      gapReasons: uniqueReasons,
    });
  }

  if (state !== "COMPLETED") {
    const reason =
      state === null
        ? "REVIEW_IN_PROGRESS"
        : state === "FAILED"
          ? "REVIEW_FAILED"
          : state === "STOPPED"
            ? "REVIEW_STOPPED"
            : "REVIEW_RESULT_INCOMPLETE";
    notifications.push({
      level: "error",
      message: literalMessage(`Review ${review.id}: ${reason}`),
      properties: { reasonCode: reason },
    });
  }

  if (codeUnavailable(review, code)) {
    notifications.push({
      level: "error",
      message: literalMessage("Code-only: CODE_ASSESSMENT_UNAVAILABLE"),
      properties: { reasonCode: "CODE_ASSESSMENT_UNAVAILABLE" },
    });
  }

  const rules = [
    ...DOMAINS.map((id) => ({ id })),
    ...(code !== null ? CODE_DOMAINS.map((id) => ({ id })) : []),
  ];

  const coverage: EnvironmentCoverage =
    typeof review.environment_coverage === "string" &&
    KNOWN_COVERAGE.has(review.environment_coverage as EnvironmentCoverage)
      ? (review.environment_coverage as EnvironmentCoverage)
      : "UNKNOWN";

  const properties: SarifReport["runs"][0]["properties"] = {
    reviewId: review.id,
    ...(options?.organizationId !== undefined
      ? { organizationId: options.organizationId }
      : {}),
    ...(options?.reviewUrl !== undefined
      ? { reviewUrl: options.reviewUrl }
      : {}),
    headCommitSha: head,
    repository:
      typeof review.repository_full_name === "string"
        ? review.repository_full_name
        : null,
    pullRequestNumber:
      typeof review.pull_request_number === "number" &&
      Number.isSafeInteger(review.pull_request_number)
        ? review.pull_request_number
        : null,
    runNumber:
      typeof review.run_number === "number" &&
      Number.isSafeInteger(review.run_number)
        ? review.run_number
        : null,
    reviewStatus: review.status,
    outcome: state,
    environmentCoverage: coverage,
    assessmentCount: review.assessment_count,
    assessments,
    ...(codeAssessmentProps !== undefined
      ? { codeAssessment: codeAssessmentProps }
      : {}),
  };

  return {
    $schema: SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Proofline",
            version: options?.toolVersion ?? SDK_VERSION,
            rules,
          },
        },
        invocations: [
          {
            executionSuccessful:
              state === "COMPLETED" && notifications.length === 0,
            toolExecutionNotifications: notifications,
          },
        ],
        results,
        properties,
      },
    ],
  };
}

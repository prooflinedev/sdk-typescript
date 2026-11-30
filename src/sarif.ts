import type { components } from "./schema.js";
import { ProoflineError } from "./transport.js";

type Review = components["schemas"]["CustomerReviewDetail"];
type Assessment = components["schemas"]["CustomerAssessment"];
type CodeAssessment = components["schemas"]["CustomerCodeAssessment"];
type Finding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

// ─── Domain registry ─────────────────────────────────────────────────────────

const INFRA_DOMAINS = [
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
] as const;

const DOMAINS: readonly string[] = [...INFRA_DOMAINS, ...CODE_DOMAINS];

const DOMAIN_INDEX = new Map<string, number>(DOMAINS.map((d, i) => [d, i]));

// ─── Constants ────────────────────────────────────────────────────────────────

const SARIF_SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";
const SARIF_VERSION = "2.1.0";
const SDK_VERSION = "10.2.3";
const SARIF_ERROR_TYPE = "urn:proofline:sdk:sarif";

const SEVERITY_LEVEL: Readonly<Record<string, string>> = {
  SERIOUS: "error",
  WARNING: "warning",
};

const HEAD_COMMIT_RE = /^[0-9a-f]{40}$|^[0-9a-f]{64}$/i;

// ─── SARIF text escaping (§§3.11.5/6) ────────────────────────────────────────

function escapeSarif(text: string): string {
  // Backslash must come first to avoid double-escaping.
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("{", "{{")
    .replaceAll("}", "}}")
    .replaceAll("[", "\\[")
    .replaceAll("]", "\\]");
}

// ─── Location status ──────────────────────────────────────────────────────────

function locationStatus(ref: EvidenceRef, headCommitSha: string): string {
  if (
    ref.kind !== "repository_file" &&
    ref.kind !== "companion_repository_file"
  ) {
    return "NON_CODE_REFERENCE";
  }
  if (ref.kind === "companion_repository_file") {
    return "COMPANION_REPOSITORY";
  }
  // repository_file from here on.
  if (ref.provenance_status !== "VERIFIED_REPOSITORY_READ") {
    return "UNVERIFIED_PROVENANCE";
  }
  if (!ref.commit_sha) {
    return "COMMIT_UNAVAILABLE";
  }
  if (ref.commit_sha.toLowerCase() !== headCommitSha.toLowerCase()) {
    return "DIFFERENT_COMMIT";
  }
  if (!ref.repository_path) {
    return "INVALID_PATH";
  }
  if (ref.start_line == null) {
    return "NO_VERIFIED_REVIEWED_LOCATION";
  }
  return "LOCATED";
}

// ─── SARIF physicalLocation builder ──────────────────────────────────────────

function physicalLocation(ref: EvidenceRef): object {
  const startLine = ref.start_line ?? 1;
  const endLine = ref.end_line ?? startLine;
  return {
    artifactLocation: {
      uri: ref.repository_path,
      uriBaseId: "%SRCROOT%",
    },
    region: {
      startLine,
      endLine,
    },
  };
}

// ─── Evidence ref record (for result.properties.evidenceReferences) ───────────

function evidenceRefRecord(
  ref: EvidenceRef,
  headCommitSha: string,
): Record<string, unknown> {
  const record: Record<string, unknown> = {
    kind: ref.kind,
    provenanceStatus: ref.provenance_status,
    locationStatus: locationStatus(ref, headCommitSha),
  };
  if (ref.commit_sha != null) record.commitSha = ref.commit_sha;
  if (ref.companion_repository != null)
    record.companionRepository = ref.companion_repository;
  if (ref.repository_path != null) record.repositoryPath = ref.repository_path;
  if (ref.start_line != null) record.startLine = ref.start_line;
  if (ref.end_line != null) record.endLine = ref.end_line;
  return record;
}

// ─── Single finding → SARIF result ───────────────────────────────────────────

function findingResult(
  finding: Finding,
  assessmentId: string,
  lane: "ENV" | "CODE",
  environmentName: string | null,
  headCommitSha: string,
): object {
  const ruleId = finding.risk_domain;
  const ruleIndex = DOMAIN_INDEX.get(ruleId);
  // Caller has already validated domain; index must exist.
  if (ruleIndex === undefined)
    throw sarifError(
      `finding ${finding.id} has unknown risk_domain '${ruleId}'`,
    );

  const level = SEVERITY_LEVEL[finding.severity];
  if (level === undefined)
    throw sarifError(
      `finding ${finding.id} has unknown severity '${finding.severity}'`,
    );

  const messageText = `${escapeSarif(finding.claim)}\n\n${escapeSarif(finding.impact)}`;

  // Primary location: first repository_file ref with repository_path + start_line and available commit.
  const primaryRef = finding.evidence_refs.find(
    (r) =>
      r.kind === "repository_file" &&
      Boolean(r.repository_path) &&
      r.start_line != null &&
      locationStatus(r, headCommitSha) !== "COMMIT_UNAVAILABLE",
  );

  // Related locations: companion_repository_file refs with repository_path + start_line.
  const companionRefs = finding.evidence_refs.filter(
    (r) =>
      r.kind === "companion_repository_file" &&
      Boolean(r.repository_path) &&
      r.start_line != null,
  );

  // Determine locationStatus from the primary evidence ref we can analyze.
  // Use the primaryRef if located, otherwise first repository_file ref even if it lacks a line.
  const primaryForStatus =
    primaryRef ??
    finding.evidence_refs.find((r) => r.kind === "repository_file") ??
    finding.evidence_refs[0];

  const locStatus =
    primaryForStatus !== undefined
      ? locationStatus(primaryForStatus, headCommitSha)
      : "NO_VERIFIED_REVIEWED_LOCATION";

  // Build result properties.
  const properties: Record<string, unknown> = {
    findingId: finding.id,
    assessmentId,
    lane,
    lifecycleState: finding.lifecycle_state,
    locationStatus: locStatus,
    evidenceReferences: finding.evidence_refs.map((r) =>
      evidenceRefRecord(r, headCommitSha),
    ),
  };
  if (lane === "ENV" && environmentName !== null) {
    properties.environment = environmentName;
  }
  if (finding.remediation != null) {
    properties.remediation = finding.remediation;
  }

  // Assemble result object.
  const result: Record<string, unknown> = {
    ruleId,
    ruleIndex,
    level,
    message: { text: messageText },
  };

  if (primaryRef !== undefined) {
    result.locations = [{ physicalLocation: physicalLocation(primaryRef) }];
  }

  if (companionRefs.length > 0) {
    result.relatedLocations = companionRefs.map((r, idx) => ({
      id: idx,
      physicalLocation: physicalLocation(r),
    }));
  }

  if (finding.finding_fingerprint) {
    result.partialFingerprints = {
      "prooflineFinding/v1": finding.finding_fingerprint,
    };
  }

  result.properties = properties;
  return result;
}

// ─── Assessment gap notifications ─────────────────────────────────────────────

function assessmentNotification(
  id: string,
  label: string,
  status: string,
  incompletenessKind: string | null | undefined,
): object {
  const reason = incompletenessKind ? ` (${incompletenessKind})` : "";
  return {
    message: {
      text: `Assessment ${id} (${label}) ended ${status}${reason} and may be incomplete.`,
    },
    level: "warning",
  };
}

function isIncomplete(
  status: string,
  incompletenessKind: string | null | undefined,
): boolean {
  return status !== "COMPLETED" || (incompletenessKind ?? null) !== null;
}

// ─── Primary repository from subjects ────────────────────────────────────────

function primaryRepository(review: Review): string | null {
  const primary = review.subjects.find((s) => s.role === "PRIMARY");
  return primary?.repository_full_name ?? null;
}

// ─── Validation ───────────────────────────────────────────────────────────────

function sarifError(detail: string): ProoflineError {
  return new ProoflineError(0, SARIF_ERROR_TYPE, detail);
}

function validateFindings(findings: Finding[]): void {
  for (const f of findings) {
    if (!SEVERITY_LEVEL[f.severity])
      throw sarifError(`finding ${f.id} has unknown severity '${f.severity}'`);
    if (!DOMAIN_INDEX.has(f.risk_domain))
      throw sarifError(
        `finding ${f.id} has unknown risk_domain '${f.risk_domain}'`,
      );
  }
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Converts a completed pull-request review into a SARIF 2.1.0 document that
 * GitHub Code Scanning, GitLab SAST, and Azure DevOps can consume directly.
 *
 * @throws {ProoflineError} with type `urn:proofline:sdk:sarif` when:
 *   - `review.kind` is not `"PULL_REQUEST"`
 *   - `review.head_commit_sha` is not a 40- or 64-character hex string
 *   - any finding has an unrecognised `severity` or `risk_domain`
 */
export function reviewSarif(review: Review, organizationId: string): object {
  // ── Preconditions ──────────────────────────────────────────────────────────
  if (review.kind !== "PULL_REQUEST") {
    throw sarifError("only PULL_REQUEST reviews can be exported as SARIF");
  }

  const headSha = review.head_commit_sha ?? "";
  if (!HEAD_COMMIT_RE.test(headSha)) {
    throw sarifError(
      "review head_commit_sha must be a 40- or 64-character hex string",
    );
  }

  // Validate all findings up-front before emitting anything.
  for (const assessment of review.assessments) {
    validateFindings(assessment.findings);
  }
  if (review.code_assessment) {
    validateFindings(review.code_assessment.findings);
  }

  // ── Collect results ────────────────────────────────────────────────────────
  const results: object[] = [];

  for (const assessment of review.assessments) {
    for (const finding of assessment.findings) {
      results.push(
        findingResult(
          finding,
          assessment.id,
          "ENV",
          assessment.environment_display_name,
          headSha,
        ),
      );
    }
  }

  const codeAssessment: CodeAssessment | null | undefined =
    review.code_assessment;
  if (codeAssessment) {
    const codeHeadSha = codeAssessment.head_commit_sha;
    for (const finding of codeAssessment.findings) {
      results.push(
        findingResult(finding, codeAssessment.id, "CODE", null, codeHeadSha),
      );
    }
  }

  // ── Build tool.driver.rules (deduplicated, in DOMAINS order) ──────────────
  const usedDomains = new Set<string>();
  for (const r of results) {
    const result = r as Record<string, unknown>;
    if (typeof result.ruleId === "string") usedDomains.add(result.ruleId);
  }
  const rules = DOMAINS.filter((d) => usedDomains.has(d)).map((d) => ({
    id: d,
  }));

  // ── Notifications (gap assessments) ───────────────────────────────────────
  const notifications: object[] = [];

  for (const assessment of review.assessments) {
    if (isIncomplete(assessment.status, assessment.incompleteness_kind)) {
      notifications.push(
        assessmentNotification(
          assessment.id,
          assessment.environment_display_name,
          assessment.status,
          assessment.incompleteness_kind,
        ),
      );
    }
  }

  if (
    codeAssessment &&
    isIncomplete(codeAssessment.status, codeAssessment.incompleteness_kind)
  ) {
    notifications.push(
      assessmentNotification(
        codeAssessment.id,
        "code",
        codeAssessment.status,
        codeAssessment.incompleteness_kind,
      ),
    );
  }

  const allAssessmentsComplete =
    review.assessments.every(
      (a) => !isIncomplete(a.status, a.incompleteness_kind),
    ) &&
    (!codeAssessment ||
      !isIncomplete(codeAssessment.status, codeAssessment.incompleteness_kind));

  // ── Run-level properties ───────────────────────────────────────────────────
  const reviewUrl = `/orgs/by-id/${organizationId}/reviews/${review.id}`;

  const outcome = deriveOutcome(review);

  const assessmentSummaries = review.assessments.map((a) => ({
    id: a.id,
    environment: a.environment_display_name,
    status: a.status,
    gapReasons: gapReasons(a),
  }));

  const runProperties: Record<string, unknown> = {
    reviewId: review.id,
    organizationId,
    reviewUrl,
    headCommitSha: headSha,
    repository: primaryRepository(review),
    pullRequestNumber: review.pull_request_number ?? null,
    runNumber: review.run_number ?? null,
    reviewStatus: review.status,
    outcome,
    assessmentCount: review.assessment_count,
    assessments: assessmentSummaries,
  };

  if (codeAssessment) {
    runProperties.codeAssessment = {
      id: codeAssessment.id,
      status: codeAssessment.status,
      ...(codeAssessment.incompleteness_kind != null
        ? { incompletenessKind: codeAssessment.incompleteness_kind }
        : {}),
    };
  }

  // ── Assemble SARIF document ────────────────────────────────────────────────
  return {
    $schema: SARIF_SCHEMA,
    version: SARIF_VERSION,
    runs: [
      {
        tool: {
          driver: {
            name: "Proofline",
            version: SDK_VERSION,
            rules,
          },
        },
        invocations: [
          {
            executionSuccessful: allAssessmentsComplete,
            ...(notifications.length > 0
              ? { toolExecutionNotifications: notifications }
              : {}),
          },
        ],
        results,
        properties: runProperties,
      },
    ],
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function deriveOutcome(review: Review): "COMPLETED" | "INCOMPLETE" | null {
  if (review.status === "PENDING" || review.status === "RUNNING") return null;
  if (review.status === "COMPLETED") return "COMPLETED";
  return "INCOMPLETE";
}

const COMPLETE_CHECKS = new Set(["READY", "BLOCKED", "NOT_APPLICABLE"]);
const COMPLETE_LIFECYCLES = new Set([
  "GATING",
  "SHADOW",
  "QUARANTINED",
  "RETIRED",
]);

function checkGap(assessment: Assessment): boolean {
  return (
    !assessment.checks.receipt_recorded ||
    !COMPLETE_CHECKS.has(assessment.checks.status) ||
    assessment.checks.families.some(
      (check) =>
        !COMPLETE_CHECKS.has(check.outcome) ||
        !COMPLETE_LIFECYCLES.has(check.lifecycle),
    )
  );
}

function gapReasons(assessment: Assessment): string[] {
  const reasons = [...(assessment.reason_codes ?? [])];
  if (assessment.incompleteness_kind)
    reasons.push(assessment.incompleteness_kind);
  if (assessment.release_evidence_gap)
    reasons.push(assessment.release_evidence_gap);
  if (checkGap(assessment))
    reasons.push(
      assessment.checks.receipt_recorded
        ? "CHECKS_UNRESOLVED"
        : "CHECK_RECEIPT_ABSENT",
    );
  return reasons;
}

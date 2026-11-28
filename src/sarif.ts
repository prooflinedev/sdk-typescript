import {
  assessmentHasGap,
  assessmentReasons,
  codeAssessment,
  codeAssessmentReasons,
  type Review,
  type ReviewOutcome,
  terminal,
  validateReview,
} from "./outcomes.js";
import type { components } from "./schema.js";
import { ProoflineError, VERSION } from "./transport.js";

type CustomerFinding = components["schemas"]["CustomerFinding"];
type EvidenceRef = components["schemas"]["CustomerEvidenceRef"];

const SARIF_SCHEMA =
  "https://docs.oasis-open.org/sarif/sarif/v2.1.0/errata01/os/schemas/sarif-schema-2.1.0.json";

const ENV_DOMAINS = [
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

export type SarifLevel = "error" | "warning";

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

export interface SarifMessage {
  text: string;
}

export interface SarifLocation {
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

export interface SarifNotification {
  level: SarifLevel;
  message: SarifMessage;
  properties: {
    assessmentId?: string;
    reasonCode: string;
  };
}

export interface SarifEvidenceProperties {
  kind: string;
  provenanceStatus: string | null;
  commitSha: string | null;
  companionRepository: string | null;
  repositoryPath: string | null;
  startLine: number | null;
  endLine: number | null;
  locationStatus: SarifLocationStatus;
}

export interface SarifResult {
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
    locationStatus: SarifLocationStatus;
    remediation?: string;
    evidenceReferences: SarifEvidenceProperties[];
  };
}

export interface SarifLog {
  $schema: string;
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
        organizationId: string;
        reviewUrl: string;
        headCommitSha: string;
        repository: string | null;
        pullRequestNumber: number | null;
        runNumber: number | null;
        reviewStatus: string;
        outcome: string | null;
        assessmentCount: number;
        assessments: {
          id: string;
          environment: string;
          status: string;
          gapReasons: string[];
        }[];
        codeAssessment?: {
          id: string;
          status: string;
          baseCommitSha: string;
          headCommitSha: string;
          gapReasons: string[];
        };
      };
    },
  ];
}

export interface ReviewSarifOptions {
  /** Reject when the outcome holds a different review ID than expected. */
  reviewId?: string;
}

function refused(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:sarif-refused", detail);
}

function isFullCommitSha(value: unknown): value is string {
  return (
    typeof value === "string" &&
    (value.length === 40 || value.length === 64) &&
    /^[0-9a-f]+$/i.test(value)
  );
}

function escapeSarifText(raw: string): string {
  // SARIF 3.11.5/6 interpret braces and bracketed link syntax even inside plain text.
  return raw.replace(/[\\{}[\]]/g, (char) => {
    if (char === "{") return "{{";
    if (char === "}") return "}}";
    return `\\${char}`;
  });
}

function isValidRepositoryPath(path: string): boolean {
  if (!path) return false;
  const segments = path.split("/");
  if (segments.some((part) => part === "" || part === "." || part === ".."))
    return false;
  for (const ch of path) {
    const code = ch.charCodeAt(0);
    if (
      code < 32 ||
      code === 127 ||
      ch === "\\" ||
      ch === ":" ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return false;
    }
  }
  return true;
}

function encodeSarifUri(path: string): string {
  const bytes = new TextEncoder().encode(path);
  let uri = "";
  for (const byte of bytes) {
    const ch = String.fromCharCode(byte);
    if (
      (byte >= 0x30 && byte <= 0x39) ||
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      ch === "-" ||
      ch === "." ||
      ch === "_" ||
      ch === "~" ||
      ch === "/"
    ) {
      uri += ch;
    } else {
      uri += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return uri;
}

function resolveEvidenceLocation(
  reference: EvidenceRef,
  headCommitSha: string,
):
  | { ok: true; path: string; startLine: number; endLine: number }
  | {
      ok: false;
      status: Exclude<
        SarifLocationStatus,
        "LOCATED" | "NO_VERIFIED_REVIEWED_LOCATION"
      >;
    } {
  if (
    reference.kind === "companion_repository_file" ||
    reference.companion_repository != null
  ) {
    return { ok: false, status: "COMPANION_REPOSITORY" };
  }
  if (reference.kind !== "repository_file") {
    return { ok: false, status: "NON_CODE_REFERENCE" };
  }
  if (reference.provenance_status !== "VERIFIED_REPOSITORY_READ") {
    return { ok: false, status: "UNVERIFIED_PROVENANCE" };
  }
  if (reference.commit_sha == null) {
    return { ok: false, status: "COMMIT_UNAVAILABLE" };
  }
  if (!isFullCommitSha(reference.commit_sha)) {
    return { ok: false, status: "INVALID_COMMIT" };
  }
  if (reference.commit_sha.toLowerCase() !== headCommitSha) {
    return { ok: false, status: "DIFFERENT_COMMIT" };
  }
  if (
    typeof reference.repository_path !== "string" ||
    !isValidRepositoryPath(reference.repository_path)
  ) {
    return { ok: false, status: "INVALID_PATH" };
  }
  const start = reference.start_line;
  if (typeof start !== "number" || !Number.isSafeInteger(start) || start <= 0) {
    return { ok: false, status: "INVALID_REGION" };
  }
  const end = reference.end_line ?? start;
  if (typeof end !== "number" || !Number.isSafeInteger(end) || end < start) {
    return { ok: false, status: "INVALID_REGION" };
  }
  return {
    ok: true,
    path: reference.repository_path,
    startLine: start,
    endLine: end,
  };
}

function findingResult(
  finding: CustomerFinding,
  source:
    | { lane: "ENV"; assessmentId: string; environment: string }
    | { lane: "CODE"; assessmentId: string },
  headCommitSha: string,
): SarifResult {
  let level: SarifLevel;
  if (finding.severity === "SERIOUS") level = "error";
  else if (finding.severity === "WARNING") level = "warning";
  else {
    throw refused(
      `finding ${finding.id} has unsupported severity ${finding.severity}; SARIF export refused`,
    );
  }

  const catalog: readonly string[] =
    source.lane === "ENV" ? ENV_DOMAINS : CODE_DOMAINS;
  const domainIndex = catalog.indexOf(finding.risk_domain);
  if (domainIndex < 0) {
    throw refused(
      `finding ${finding.id} has unsupported risk domain ${finding.risk_domain}; SARIF export refused`,
    );
  }
  const ruleOffset = source.lane === "ENV" ? 0 : ENV_DOMAINS.length;

  const dedupedLocations: SarifLocation[] = [];
  const seen = new Set<string>();
  const evidenceReferences: SarifEvidenceProperties[] =
    finding.evidence_refs.map((reference) => {
      const resolved = resolveEvidenceLocation(reference, headCommitSha);
      let locationStatus: SarifLocationStatus;
      if (resolved.ok) {
        locationStatus = "LOCATED";
        const key = `${resolved.path}\0${resolved.startLine}\0${resolved.endLine}`;
        if (!seen.has(key)) {
          seen.add(key);
          dedupedLocations.push({
            physicalLocation: {
              artifactLocation: {
                uri: encodeSarifUri(resolved.path),
                uriBaseId: "%SRCROOT%",
              },
              region: {
                startLine: resolved.startLine,
                endLine: resolved.endLine,
              },
            },
          });
        }
      } else {
        locationStatus = resolved.status;
      }
      return {
        kind: reference.kind,
        provenanceStatus: reference.provenance_status ?? null,
        commitSha: reference.commit_sha ?? null,
        companionRepository: reference.companion_repository ?? null,
        repositoryPath: reference.repository_path ?? null,
        startLine: reference.start_line ?? null,
        endLine: reference.end_line ?? null,
        locationStatus,
      };
    });

  const locations = dedupedLocations.slice(0, 1);
  const relatedLocations = dedupedLocations.slice(1);
  const locationStatus: SarifLocationStatus =
    locations.length > 0 ? "LOCATED" : "NO_VERIFIED_REVIEWED_LOCATION";
  const rawMessage =
    source.lane === "CODE"
      ? `Code-only finding\n\n${finding.claim}\n\n${finding.impact}`
      : `${finding.claim}\n\n${finding.impact}`;

  return {
    ruleId: catalog[domainIndex] as string,
    ruleIndex: ruleOffset + domainIndex,
    level,
    message: { text: escapeSarifText(rawMessage) },
    locations,
    ...(typeof finding.finding_fingerprint === "string" &&
    finding.finding_fingerprint.length > 0
      ? {
          partialFingerprints: {
            "prooflineFinding/v1": finding.finding_fingerprint,
          },
        }
      : {}),
    ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
    properties: {
      findingId: finding.id,
      assessmentId: source.assessmentId,
      lane: source.lane,
      ...(source.lane === "ENV" ? { environment: source.environment } : {}),
      lifecycleState: finding.lifecycle_state,
      locationStatus,
      ...(typeof finding.remediation === "string"
        ? { remediation: finding.remediation }
        : {}),
      evidenceReferences,
    },
  };
}

function validateSarifSubject(
  detail: Review,
  requestedReviewId?: string,
): asserts detail is Review & { head_commit_sha: string } {
  if (requestedReviewId !== undefined && detail.id !== requestedReviewId) {
    throw refused(
      `requested review ${requestedReviewId}, but outcome carries review ${detail.id}; SARIF export refused`,
    );
  }
  validateReview(detail, detail.id);
  if (detail.kind !== "PULL_REQUEST") {
    throw refused(
      `review ${detail.id} has kind ${detail.kind}; SARIF export requires a retained pull-request review`,
    );
  }
  if (!isFullCommitSha(detail.head_commit_sha)) {
    throw refused(
      `review ${detail.id} does not record a full commit SHA; SARIF export requires an immutable pull-request head`,
    );
  }
}

/**
 * Exports a retained pull-request `ReviewOutcome` as a static SARIF 2.1.0 document
 * compatible with GitHub Code Scanning and Proofline CLI `--sarif`. Refuses
 * incomplete identities, non-PR reviews, missing head SHAs, or unknown finding schemas.
 */
export function reviewSarif(
  outcome: ReviewOutcome,
  organizationId: string,
  options: ReviewSarifOptions = {},
): SarifLog {
  if (
    typeof organizationId !== "string" ||
    !organizationId ||
    organizationId.trim() !== organizationId
  ) {
    throw new TypeError("organizationId must be a non-empty trimmed string");
  }
  const detail = outcome.review;
  if (!detail) {
    throw refused("SARIF export requires a retained review detail");
  }
  validateSarifSubject(detail, options.reviewId);

  const head = detail.head_commit_sha.toLowerCase();
  const state = terminal(detail);
  const results: SarifResult[] = [];
  const notifications: SarifNotification[] = [];
  const assessments: SarifLog["runs"][0]["properties"]["assessments"] = [];

  const code = codeAssessment(detail);
  let codeProps:
    | NonNullable<SarifLog["runs"][0]["properties"]["codeAssessment"]>
    | undefined;
  if (code) {
    for (const finding of code.findings) {
      results.push(
        findingResult(finding, { lane: "CODE", assessmentId: code.id }, head),
      );
    }
    const reasons = codeAssessmentReasons(code);
    for (const reason of reasons) {
      notifications.push({
        level: "error",
        message: { text: escapeSarifText(`Code-only: ${reason}`) },
        properties: { assessmentId: code.id, reasonCode: reason },
      });
    }
    codeProps = {
      id: code.id,
      status: code.status,
      baseCommitSha: code.base_commit_sha,
      headCommitSha: code.head_commit_sha,
      gapReasons: reasons,
    };
  }

  for (const assessment of detail.assessments) {
    for (const finding of assessment.findings) {
      results.push(
        findingResult(
          finding,
          {
            lane: "ENV",
            assessmentId: assessment.id,
            environment: assessment.environment_display_name,
          },
          head,
        ),
      );
    }
    const reasons = assessmentHasGap(assessment)
      ? Array.from(new Set(assessmentReasons(assessment))).sort()
      : [];
    for (const reason of reasons) {
      notifications.push({
        level: "error",
        message: {
          text: escapeSarifText(
            `${assessment.environment_display_name}: ${reason}`,
          ),
        },
        properties: { assessmentId: assessment.id, reasonCode: reason },
      });
    }
    assessments.push({
      id: assessment.id,
      environment: assessment.environment_display_name,
      status: assessment.status,
      gapReasons: reasons,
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
      message: { text: escapeSarifText(`Review ${detail.id}: ${reason}`) },
      properties: { reasonCode: reason },
    });
  }

  if (
    detail.assessment_count === 0 &&
    detail.assessments.length === 0 &&
    !code
  ) {
    notifications.push({
      level: "error",
      message: {
        text: escapeSarifText("Code-only: CODE_ASSESSMENT_UNAVAILABLE"),
      },
      properties: { reasonCode: "CODE_ASSESSMENT_UNAVAILABLE" },
    });
  }

  if (detail.assessment_count !== detail.assessments.length) {
    notifications.push({
      level: "error",
      message: {
        text: escapeSarifText(
          `Review ${detail.id}: ASSESSMENT_HISTORY_UNAVAILABLE`,
        ),
      },
      properties: { reasonCode: "ASSESSMENT_HISTORY_UNAVAILABLE" },
    });
  }

  const rules = [...ENV_DOMAINS, ...(code ? CODE_DOMAINS : [])].map((id) => ({
    id,
  }));

  return {
    $schema: SARIF_SCHEMA,
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Proofline",
            version: VERSION,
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
        properties: {
          reviewId: detail.id,
          organizationId,
          reviewUrl: outcome.reviewUrl,
          headCommitSha: head,
          repository: detail.repository_full_name ?? null,
          pullRequestNumber: detail.pull_request_number ?? null,
          runNumber: detail.run_number ?? null,
          reviewStatus: detail.status,
          outcome: state,
          assessmentCount: detail.assessment_count,
          assessments,
          ...(codeProps ? { codeAssessment: codeProps } : {}),
        },
      },
    ],
  };
}

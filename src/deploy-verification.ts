import type { components } from "./schema.js";
import { ProoflineError, sleep, type Transport } from "./transport.js";

export type CommitDeploy = components["schemas"]["CommitDeploy"];
export type CommitDeployVerifications =
  components["schemas"]["CommitDeployVerifications"];
export type DeployCheckpoint = components["schemas"]["DeployCheckpoint"];
export type DeployCheckResult = components["schemas"]["DeployCheckResult"];
export type DeployCoverageCheckpoint =
  components["schemas"]["DeployCoverageCheckpoint"];
export type DeployCoverageState = components["schemas"]["DeployCoverageState"];
export type DeployVerificationGap =
  components["schemas"]["DeployVerificationGap"];

export type DeployVerificationStatus =
  | "VERIFIED"
  | "REGRESSED"
  | "SUPERSEDED"
  | "INCOMPLETE"
  | "FAILED"
  | "UNVERIFIED"
  | "INACTIVE"
  | "TIMED_OUT";

export interface DeployVerificationWaitOptions {
  /** Maximum total wait time in milliseconds across deploy discovery and checkpoint polling. Defaults to 25 minutes. */
  timeoutMs?: number;
  /**
   * Stop waiting once every checkpoint through this window records a result (or earlier if a
   * regression or terminal deploy state is recorded). When omitted, waits across all four
   * checkpoints (`LANDING` through `DAY_1`) or until `verification_ended` becomes true.
   */
  untilCheckpoint?: DeployCheckpoint;
  /** Match only deploys recorded in this Proofline environment UUID. */
  environmentId?: string;
  /** Match only deploys targeting this GitHub Environment name. */
  githubEnvironment?: string;
  /** Match only deploys with this deployment task (for example `deploy` or `deploy:web`). */
  deploymentTask?: string;
  /** Match only the deploy carrying this GitHub deployment ID in `github_deployment_ids`. */
  githubDeploymentId?: number;
  /** Match only the deploy carrying this AWS CodePipeline execution ID or Amplify job ID. */
  awsRunId?: string;
}

export interface DeployVerificationOutcome {
  status: DeployVerificationStatus;
  deployUrl: string | null;
  deploy: CommitDeploy | null;
  completedCheckpoints: DeployCheckpoint[];
  gaps: DeployVerificationGap[];
  rolledBack: boolean;
  reason: string | null;
}

const CHECKPOINT_ORDER: readonly DeployCheckpoint[] = [
  "LANDING",
  "MINUTES_20",
  "HOUR_1",
  "DAY_1",
];

const CHECKPOINT_INDEX = new Map<string, number>(
  CHECKPOINT_ORDER.map((name, idx) => [name, idx]),
);

const KNOWN_CHECK_RESULTS = new Set<string>([
  "HEALTHY",
  "REGRESSED",
  "SUPERSEDED",
  "INCOMPLETE",
]);

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function validateNonEmptyIdentifier(value: string, name: string): void {
  if (typeof value !== "string" || !value.trim() || /\s/.test(value))
    throw new TypeError(
      `${name} must be a nonempty identifier without whitespace`,
    );
}

function validateWaitArguments(
  orgId: string,
  repoId: string,
  commitSha: string,
  options: DeployVerificationWaitOptions,
): { timeout: number; targetIndex: number | null } {
  validateNonEmptyIdentifier(orgId, "orgId");
  validateNonEmptyIdentifier(repoId, "repoId");
  if (typeof commitSha !== "string" || !/^[0-9a-f]{40}$/.test(commitSha))
    throw new TypeError(
      "commitSha must be a full 40-character lowercase commit SHA",
    );

  const timeout = options.timeoutMs ?? 25 * 60_000;
  if (!Number.isFinite(timeout) || timeout < 0)
    throw new TypeError("timeoutMs must be finite and nonnegative");

  let targetIndex: number | null = null;
  if (options.untilCheckpoint !== undefined) {
    const idx = CHECKPOINT_INDEX.get(options.untilCheckpoint);
    if (idx === undefined)
      throw new TypeError(
        "untilCheckpoint must be LANDING, MINUTES_20, HOUR_1, or DAY_1",
      );
    targetIndex = idx;
  }

  for (const [key, val] of [
    ["environmentId", options.environmentId],
    ["githubEnvironment", options.githubEnvironment],
    ["deploymentTask", options.deploymentTask],
    ["awsRunId", options.awsRunId],
  ] as const) {
    if (val !== undefined && (typeof val !== "string" || val.length === 0))
      throw new TypeError(`${key} must be a nonempty string`);
  }

  if (
    options.githubDeploymentId !== undefined &&
    (!Number.isSafeInteger(options.githubDeploymentId) ||
      options.githubDeploymentId <= 0)
  ) {
    throw new TypeError("githubDeploymentId must be a positive integer");
  }

  return { timeout, targetIndex };
}

function validateVerificationsEnvelope(
  value: unknown,
): asserts value is CommitDeployVerifications {
  if (
    !isObject(value) ||
    typeof value.recorded !== "boolean" ||
    !Array.isArray(value.deploys)
  ) {
    throw protocol(
      "the commit deploy verifications response has no typed envelope",
    );
  }
  if (!value.recorded && value.deploys.length > 0) {
    throw protocol(
      "the commit deploy verifications response reports unrecorded deploys",
    );
  }
  for (const deploy of value.deploys) {
    if (
      !isObject(deploy) ||
      typeof deploy.environment_id !== "string" ||
      !deploy.environment_id ||
      typeof deploy.state !== "string" ||
      !deploy.state ||
      typeof deploy.regressed !== "boolean" ||
      !Array.isArray(deploy.checkpoints) ||
      !isStringArray(deploy.gaps)
    ) {
      throw protocol(
        "a commit deploy entry has no typed verification envelope",
      );
    }
    if (
      !isOptionalString(deploy.deploy_url) ||
      !isOptionalString(deploy.github_environment) ||
      !isOptionalString(deploy.deployment_task) ||
      !isOptionalString(deploy.aws_run_id) ||
      !isOptionalString(deploy.aws_provider)
    ) {
      throw protocol("a commit deploy metadata field is malformed");
    }
    if (
      (deploy.verification_ended !== undefined &&
        typeof deploy.verification_ended !== "boolean") ||
      (deploy.rolled_back !== undefined &&
        typeof deploy.rolled_back !== "boolean")
    ) {
      throw protocol("a commit deploy lifecycle flag is malformed");
    }
    if (
      deploy.github_deployment_ids !== undefined &&
      (!Array.isArray(deploy.github_deployment_ids) ||
        !deploy.github_deployment_ids.every(
          (id) => Number.isSafeInteger(id) && id > 0,
        ))
    ) {
      throw protocol("a commit deploy has malformed GitHub deployment IDs");
    }

    const seenCheckpoints = new Set<string>();
    let previousOrder = -1;
    for (const entry of deploy.checkpoints) {
      if (
        !isObject(entry) ||
        typeof entry.checkpoint !== "string" ||
        !CHECKPOINT_INDEX.has(entry.checkpoint) ||
        typeof entry.due_at !== "string" ||
        !entry.due_at
      ) {
        throw protocol("a deploy coverage checkpoint is malformed");
      }
      const order = CHECKPOINT_INDEX.get(entry.checkpoint) ?? -1;
      if (seenCheckpoints.has(entry.checkpoint) || order <= previousOrder) {
        throw protocol(
          "deploy coverage checkpoints must appear in canonical order without duplicates",
        );
      }
      seenCheckpoints.add(entry.checkpoint);
      previousOrder = order;
      if (
        entry.result !== undefined &&
        entry.result !== null &&
        typeof entry.result !== "string"
      ) {
        throw protocol("a deploy checkpoint result is malformed");
      }
      if (entry.gaps !== undefined && !isStringArray(entry.gaps)) {
        throw protocol("a deploy checkpoint gap list is malformed");
      }
    }
  }
}

function matchesDeploySelector(
  deploy: CommitDeploy,
  options: DeployVerificationWaitOptions,
): boolean {
  if (
    options.environmentId !== undefined &&
    deploy.environment_id !== options.environmentId
  )
    return false;
  if (
    options.githubEnvironment !== undefined &&
    deploy.github_environment !== options.githubEnvironment
  )
    return false;
  if (
    options.deploymentTask !== undefined &&
    deploy.deployment_task !== options.deploymentTask
  )
    return false;
  if (options.awsRunId !== undefined && deploy.aws_run_id !== options.awsRunId)
    return false;
  if (
    options.githubDeploymentId !== undefined &&
    !(deploy.github_deployment_ids ?? []).includes(options.githubDeploymentId)
  )
    return false;
  return true;
}

function selectTargetDeploy(
  verifications: CommitDeployVerifications,
  options: DeployVerificationWaitOptions,
): CommitDeploy | null {
  if (!verifications.recorded || verifications.deploys.length === 0)
    return null;
  let selected: CommitDeploy | null = null;
  // Server returns deploys earliest-landing-first; select the latest matching deploy.
  for (const deploy of verifications.deploys) {
    if (matchesDeploySelector(deploy, options)) selected = deploy;
  }
  return selected;
}

function collectGaps(
  deploy: CommitDeploy | null,
  maxCheckpointIndex: number | null,
): DeployVerificationGap[] {
  if (!deploy) return [];
  const ordered: DeployVerificationGap[] = [];
  const seen = new Set<DeployVerificationGap>();
  const add = (gap: DeployVerificationGap) => {
    if (!seen.has(gap)) {
      seen.add(gap);
      ordered.push(gap);
    }
  };
  for (const cp of deploy.checkpoints) {
    const idx = CHECKPOINT_INDEX.get(cp.checkpoint) ?? 0;
    if (maxCheckpointIndex === null || idx <= maxCheckpointIndex) {
      for (const gap of cp.gaps ?? []) add(gap);
    }
  }
  if (
    maxCheckpointIndex === null ||
    maxCheckpointIndex === CHECKPOINT_ORDER.length - 1 ||
    deploy.verification_ended
  ) {
    for (const gap of deploy.gaps) add(gap);
  }
  return ordered;
}

function completedCheckpointsOf(
  deploy: CommitDeploy | null,
): DeployCheckpoint[] {
  if (!deploy) return [];
  return deploy.checkpoints
    .filter((cp) => cp.result !== undefined && cp.result !== null)
    .map((cp) => cp.checkpoint);
}

function buildOutcome(
  status: DeployVerificationStatus,
  deploy: CommitDeploy | null,
  targetIndex: number | null,
  reason: string | null,
): DeployVerificationOutcome {
  return {
    status,
    deployUrl: deploy?.deploy_url ?? null,
    deploy,
    completedCheckpoints: completedCheckpointsOf(deploy),
    gaps: collectGaps(deploy, targetIndex),
    rolledBack: Boolean(deploy?.rolled_back || deploy?.rolled_back_by),
    reason,
  };
}

function evaluateDeploy(
  deploy: CommitDeploy,
  targetIndex: number | null,
): DeployVerificationOutcome | null {
  // 1. Any recorded regression terminates waiting immediately regardless of remaining checkpoints.
  const hasCheckpointRegression = deploy.checkpoints.some(
    (cp) => cp.result === "REGRESSED",
  );
  if (deploy.regressed || hasCheckpointRegression) {
    return buildOutcome(
      "REGRESSED",
      deploy,
      targetIndex,
      "one or more deploy verification checkpoints recorded a regression",
    );
  }

  // 2. Hard terminal failure or inactive states on the deploy envelope.
  if (deploy.state === "FAILED") {
    return buildOutcome(
      "FAILED",
      deploy,
      targetIndex,
      "the deploy verification failed",
    );
  }
  if (deploy.state === "INACTIVE") {
    return buildOutcome(
      "INACTIVE",
      deploy,
      targetIndex,
      "deploy verification is inactive for this environment",
    );
  }

  const effectiveTargetIndex = targetIndex ?? CHECKPOINT_ORDER.length - 1;
  const requiredNames = CHECKPOINT_ORDER.slice(0, effectiveTargetIndex + 1);
  const byName = new Map<DeployCheckpoint, DeployCoverageCheckpoint>(
    deploy.checkpoints.map((cp) => [cp.checkpoint, cp]),
  );

  // Check whether every checkpoint through effectiveTargetIndex has a recorded result.
  const windowEntries = requiredNames.map((name) => byName.get(name));
  const windowComplete =
    deploy.checkpoints.length > 0 &&
    windowEntries.every(
      (cp): cp is DeployCoverageCheckpoint =>
        cp !== undefined && cp.result !== undefined && cp.result !== null,
    );

  if (windowComplete) {
    const unknownResult = windowEntries.some(
      (cp) => !KNOWN_CHECK_RESULTS.has(cp.result as string),
    );
    if (unknownResult) {
      return buildOutcome(
        "INCOMPLETE",
        deploy,
        targetIndex,
        "one or more checkpoint results are unrecognized",
      );
    }
    const windowGaps = collectGaps(deploy, targetIndex);
    const anyIncomplete = windowEntries.some(
      (cp) => cp.result === "INCOMPLETE",
    );
    if (anyIncomplete || windowGaps.length > 0) {
      return buildOutcome(
        "INCOMPLETE",
        deploy,
        targetIndex,
        "one or more checkpoints in the requested window recorded verification gaps",
      );
    }
    const anySuperseded = windowEntries.some(
      (cp) => cp.result === "SUPERSEDED",
    );
    if (
      anySuperseded ||
      deploy.state === "SUPERSEDED" ||
      deploy.state === "VERIFIED_UNTIL_SUPERSEDED"
    ) {
      return buildOutcome(
        "SUPERSEDED",
        deploy,
        targetIndex,
        "a newer deploy superseded this deploy during the verification window",
      );
    }
    if (targetIndex === null && deploy.state !== "VERIFIED") {
      if (!deploy.verification_ended) return null;
      return buildOutcome(
        "INCOMPLETE",
        deploy,
        targetIndex,
        "the deploy state did not reach VERIFIED across all checkpoints",
      );
    }
    return buildOutcome("VERIFIED", deploy, targetIndex, null);
  }

  // 3. Superseded before the requested checkpoint window finished.
  if (
    deploy.state === "SUPERSEDED" ||
    deploy.state === "VERIFIED_UNTIL_SUPERSEDED"
  ) {
    const windowGaps = collectGaps(deploy, targetIndex);
    const anyIncomplete = deploy.checkpoints.some(
      (cp) =>
        (CHECKPOINT_INDEX.get(cp.checkpoint) ?? 0) <= effectiveTargetIndex &&
        cp.result === "INCOMPLETE",
    );
    if (anyIncomplete || (targetIndex === null && windowGaps.length > 0)) {
      return buildOutcome(
        "INCOMPLETE",
        deploy,
        targetIndex,
        "the deploy recorded verification gaps before being superseded",
      );
    }
    return buildOutcome(
      "SUPERSEDED",
      deploy,
      targetIndex,
      "a newer deploy superseded this deploy before remaining checkpoints ran",
    );
  }

  // 4. If verification_ended is true, no unrecorded checkpoint will ever arrive.
  if (deploy.verification_ended === true) {
    if (deploy.state === "UNVERIFIED" && deploy.checkpoints.length === 0) {
      return buildOutcome(
        "UNVERIFIED",
        deploy,
        targetIndex,
        "no deploy verification was started for this deploy",
      );
    }
    return buildOutcome(
      "INCOMPLETE",
      deploy,
      targetIndex,
      "deploy verification ended before all requested checkpoints recorded results",
    );
  }

  return null;
}

export async function waitForDeployVerificationImpl(
  transport: Transport,
  orgId: string,
  repoId: string,
  commitSha: string,
  options: DeployVerificationWaitOptions = {},
): Promise<DeployVerificationOutcome> {
  const { timeout, targetIndex } = validateWaitArguments(
    orgId,
    repoId,
    commitSha,
    options,
  );
  const deadline = performance.now() + timeout;
  let latestDeploy: CommitDeploy | null = null;
  let interval = 5_000;

  for (;;) {
    if (performance.now() >= deadline) {
      return buildOutcome(
        "TIMED_OUT",
        latestDeploy,
        targetIndex,
        latestDeploy === null
          ? "no matching deploy was recorded before timeoutMs"
          : "deploy verification did not finish before timeoutMs",
      );
    }

    let verifications: CommitDeployVerifications;
    try {
      verifications = await transport.request<CommitDeployVerifications>(
        "GET",
        "/api/v1/organizations/{org_id}/repositories/{repo_id}/commits/{commit_sha}/deploy-verifications",
        {
          path: {
            org_id: orgId,
            repo_id: repoId,
            commit_sha: commitSha,
          },
        },
        deadline,
      );
    } catch (error) {
      if (
        error instanceof ProoflineError &&
        (error.type === "urn:proofline:sdk:timeout" ||
          (error.status === 0 && performance.now() >= deadline))
      ) {
        return buildOutcome(
          "TIMED_OUT",
          latestDeploy,
          targetIndex,
          latestDeploy === null
            ? "no matching deploy was recorded before timeoutMs"
            : "deploy verification did not finish before timeoutMs",
        );
      }
      throw error;
    }

    validateVerificationsEnvelope(verifications);
    const matched = selectTargetDeploy(verifications, options);
    if (matched !== null) {
      latestDeploy = matched;
      const evaluated = evaluateDeploy(matched, targetIndex);
      if (evaluated !== null) return evaluated;
    }

    await sleep(Math.min(interval, Math.max(0, deadline - performance.now())));
    interval = Math.min(interval * 2, 60_000);
  }
}

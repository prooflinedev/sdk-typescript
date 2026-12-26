import type { ListRechecksParameters } from "./operations.js";
import type { components } from "./schema.js";
import { ProoflineError, sleep } from "./transport.js";

export type Recheck = components["schemas"]["RecheckResult"];
type PendingRecheck = Recheck & { outcome: "pending" };
type CompletedRecheckWait = {
  status: "COMPLETED";
  recheck: Recheck & { outcome: Exclude<Recheck["outcome"], "pending"> };
  reason: null;
};

export interface WaitForRecheckOptions {
  /** Overall wait, including requests and retries. Defaults to 20 minutes. */
  timeoutMs?: number;
}

export type RecheckWaitResult =
  | CompletedRecheckWait
  | {
      status: "TIMED_OUT";
      /** Last matching observation, initially the supplied receipt. */
      recheck: PendingRecheck;
      reason: string;
    };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sha = /^[0-9a-f]{40}$/i;

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validRecheck(value: unknown): value is Recheck {
  if (
    !object(value) ||
    typeof value.subject !== "string" ||
    !["finding", "fix", "evidence"].includes(value.subject) ||
    typeof value.subject_id !== "string" ||
    !uuid.test(value.subject_id) ||
    typeof value.commit_sha !== "string" ||
    !sha.test(value.commit_sha) ||
    typeof value.outcome !== "string" ||
    !["pending", "found", "not_found", "not_established"].includes(
      value.outcome,
    ) ||
    typeof value.started_at !== "string" ||
    !Number.isFinite(Date.parse(value.started_at)) ||
    (value.reason !== undefined &&
      value.reason !== null &&
      typeof value.reason !== "string")
  )
    return false;
  if (value.record === undefined || value.record === null) return true;
  return (
    object(value.record) &&
    typeof value.record.id === "string" &&
    uuid.test(value.record.id) &&
    value.record.kind ===
      (value.subject === "finding"
        ? "review"
        : value.subject === "fix"
          ? "fix_recheck"
          : "evidence_recheck")
  );
}

function invalid(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function sameId(left: string, right: string): boolean {
  return left.toLowerCase() === right.toLowerCase();
}

function completed(
  recheck: Recheck & { outcome: Exclude<Recheck["outcome"], "pending"> },
): CompletedRecheckWait {
  return {
    status: "COMPLETED",
    recheck: { ...recheck, outcome: recheck.outcome },
    reason: null,
  };
}

/** Internal timing dependency; not part of the package's public API. */
interface RecheckClock {
  now(): number;
  sleep(milliseconds: number): Promise<void>;
}

const systemClock: RecheckClock = {
  now: () => performance.now(),
  sleep,
};

type ReadRechecks = (
  parameters: ListRechecksParameters,
  deadline: number,
) => Promise<unknown>;

/**
 * Internal implementation; the public entry point is ProoflineClient.waitForRecheck.
 * The reader must enforce deadlines using the supplied clock's time domain.
 */
export async function waitForRecheck(
  read: ReadRechecks,
  orgId: string,
  attempt: Recheck,
  options: WaitForRecheckOptions = {},
  clock: RecheckClock = systemClock,
): Promise<RecheckWaitResult> {
  const timeout = options.timeoutMs ?? 20 * 60_000;
  if (!Number.isSafeInteger(timeout) || timeout < 0)
    throw new TypeError("timeoutMs must be a nonnegative safe integer");
  if (typeof orgId !== "string" || !uuid.test(orgId))
    throw new TypeError("orgId must be a UUID");
  if (!validRecheck(attempt) || attempt.subject === "evidence")
    throw new TypeError(
      "attempt must be a valid finding or fix re-check receipt",
    );

  // A caller can mutate the original receipt while a request or sleep is pending.
  const target: Recheck = {
    ...attempt,
    ...(attempt.record ? { record: { ...attempt.record } } : {}),
  };
  if (target.outcome !== "pending")
    return completed({ ...target, outcome: target.outcome });
  const record = target.record;
  if (!record)
    throw new TypeError(
      "a pending re-check receipt must have a deciding record",
    );

  const deadline = clock.now() + timeout;
  let last: PendingRecheck = { ...target, outcome: target.outcome };
  let missing = false;
  let interval = 5_000;
  const timedOut = (): RecheckWaitResult => ({
    status: "TIMED_OUT",
    recheck: last,
    reason: missing
      ? "the requested attempt was absent from the latest re-checks before timeoutMs; its outcome is unknown"
      : "the re-check did not finish before timeoutMs",
  });

  for (;;) {
    if (clock.now() >= deadline) return timedOut();
    let page: unknown;
    try {
      page = await read(
        {
          path: { org_id: orgId },
          query: { subject: target.subject, id: target.subject_id },
        },
        deadline,
      );
    } catch (error) {
      if (
        error instanceof ProoflineError &&
        error.status === 0 &&
        (error.type === "urn:proofline:sdk:timeout" ||
          (error.type === "urn:proofline:sdk:transport" &&
            clock.now() >= deadline))
      )
        return timedOut();
      throw error;
    }
    if (clock.now() >= deadline) return timedOut();
    if (
      !object(page) ||
      !Array.isArray(page.rechecks) ||
      !page.rechecks.every(validRecheck)
    )
      throw invalid("the re-check list has no valid results");

    const matches = page.rechecks.filter(
      (item: Recheck) =>
        item.subject === target.subject &&
        sameId(item.subject_id, target.subject_id) &&
        sameId(item.commit_sha, target.commit_sha) &&
        item.record?.kind === record.kind &&
        sameId(item.record.id, record.id),
    );
    if (matches.length > 1)
      throw invalid("the re-check list contains duplicate attempt identities");
    const match: Recheck | undefined = matches[0];
    missing = match === undefined;
    if (match) {
      if (match.outcome !== "pending")
        return completed({ ...match, outcome: match.outcome });
      last = { ...match, outcome: match.outcome };
    }
    await clock.sleep(Math.min(interval, Math.max(0, deadline - clock.now())));
    interval = Math.min(interval * 2, 60_000);
  }
}

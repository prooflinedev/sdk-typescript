import type { Operations } from "./operations.js";
import type { components } from "./schema.js";
import { ProoflineError, requireUuid, sleep } from "./transport.js";

type NotificationDefaults = components["schemas"]["NotificationDefaults"];
export type NotificationKind = components["schemas"]["NotificationKind"];

export interface NotificationDefaultUpdateOptions {
  /** Times to re-read after a 412, from 0 to 10. Default 3. */
  maxConflicts?: number;
  /** Times to resend an undecided write, from 0 to 10. Default 2. */
  maxRetries?: number;
}

export interface NotificationDefaultUpdate {
  /** The latest snapshot read or written. */
  defaults: NotificationDefaults;
  revision: string;
  /** Strong quoted validator for a follow-up If-Match. */
  etag: string;
  kind: NotificationKind;
  /** The organization's saved default, or null when `catalogDefault` applies. */
  enabled: boolean | null;
  effectiveEnabled: boolean;
  /** True only when this call completed a PATCH. */
  written: boolean;
  /** 412 responses handled. */
  conflicts: number;
}

// Keyed by every documented kind, so a contract change fails the type check.
const KINDS = {
  ANSWER_READY: true,
  CREDITS_LOW: true,
  DEPLOYMENT_GATE: true,
  DEPLOYMENT_OUTCOME: true,
  DEPLOY_REGRESSION: true,
  EVIDENCE_RECHECK: true,
  FIX_OFFERED: true,
  FIX_RECHECK_FAILED: true,
  INTEGRATION_BROKEN: true,
  INVESTIGATION_RESULT: true,
  LATENT_RISK_FOUND: true,
  REVIEW_PUBLISHED: true,
  REVIEW_UPDATED: true,
  SETUP_TASK_OPENED: true,
  SPEND_LIMIT_REACHED: true,
  TERRAFORM_OUTCOME: true,
  TERRAFORM_REQUEST: true,
  TERRAFORM_RETRY: true,
  TOPUP_FAILED: true,
  TRIAL_ENDING: true,
  WEEKLY_SUMMARY: true,
} satisfies Record<NotificationKind, true>;

const UNDECIDED_STATUSES = [429, 502, 503, 504];

function invalidResponse(): ProoflineError {
  return new ProoflineError(
    0,
    "urn:proofline:sdk:invalid-response",
    "the notification defaults response does not match the public contract",
  );
}

function limit(value: number, name: string): number {
  if (!Number.isInteger(value) || value < 0 || value > 10)
    throw new TypeError(`${name} must be an integer from 0 to 10`);
  return value;
}

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// RFC 9110 entity-tag without the weak prefix.
const STRONG_ETAG = /^"[!#-~\x80-\xff]+"$/;

function snapshot(
  response: { body: unknown; etag: string | null },
  kind: NotificationKind,
) {
  const { body } = response;
  if (
    !object(body) ||
    typeof body.revision !== "string" ||
    !body.revision ||
    !Array.isArray(body.defaults)
  )
    throw invalidResponse();
  const etag = response.etag ?? `"${body.revision}"`;
  if (!STRONG_ETAG.test(etag)) throw invalidResponse();
  const seen = new Set<string>();
  let match: { enabled: boolean | null; effective: boolean } | undefined;
  for (const entry of body.defaults as unknown[]) {
    if (
      !object(entry) ||
      typeof entry.kind !== "string" ||
      !entry.kind ||
      seen.has(entry.kind) ||
      typeof entry.catalog_default !== "boolean"
    )
      throw invalidResponse();
    seen.add(entry.kind);
    const enabled = entry.enabled ?? null;
    if (enabled !== null && typeof enabled !== "boolean")
      throw invalidResponse();
    if (entry.kind === kind)
      match = { enabled, effective: enabled ?? entry.catalog_default };
  }
  return {
    defaults: body as NotificationDefaults,
    revision: body.revision,
    etag,
    match,
  };
}

function undecided(error: ProoflineError): boolean {
  return error.status === 0
    ? error.type === "urn:proofline:sdk:transport"
    : UNDECIDED_STATUSES.includes(error.status);
}

export async function updateNotificationDefault(
  api: Pick<
    Operations,
    "getNotificationDefaults" | "patchNotificationDefaults"
  >,
  orgId: string,
  kind: NotificationKind,
  enabled: boolean | null,
  options: NotificationDefaultUpdateOptions,
): Promise<NotificationDefaultUpdate> {
  requireUuid(orgId, "orgId");
  if (typeof kind !== "string" || !Object.hasOwn(KINDS, kind))
    throw new TypeError("kind must be a documented notification kind");
  if (enabled !== null && typeof enabled !== "boolean")
    throw new TypeError("enabled must be true, false or null");
  const maxConflicts = limit(options.maxConflicts ?? 3, "maxConflicts");
  const maxRetries = limit(options.maxRetries ?? 2, "maxRetries");
  const path = { org_id: orgId };
  let conflicts = 0;

  const result = (
    { match, ...read }: ReturnType<typeof snapshot>,
    written: boolean,
  ): NotificationDefaultUpdate => {
    if (!match || match.enabled !== enabled) throw invalidResponse();
    return {
      ...read,
      kind,
      enabled,
      effectiveEnabled: match.effective,
      written,
      conflicts,
    };
  };

  reread: for (;;) {
    const current = snapshot(await api.getNotificationDefaults({ path }), kind);
    // An unlisted kind is still sent, so the server's refusal reaches the caller.
    if (current.match?.enabled === enabled)
      return result(current, false);
    const header = {
      "If-Match": current.etag,
      "Idempotency-Key": crypto.randomUUID(),
    };
    for (let retry = 0; ; retry += 1) {
      try {
        const updated = await api.patchNotificationDefaults(
          { path, header },
          { kind, enabled },
        );
        return result(snapshot(updated, kind), true);
      } catch (error) {
        if (!(error instanceof ProoflineError)) throw error;
        if (undecided(error) && retry < maxRetries) {
          // Jittered backoff of at most 8 seconds, as in the Python SDK.
          await sleep(Math.min(8, 2 ** retry) * (500 + Math.random() * 500));
          continue;
        }
        if (error.status === 412 && conflicts < maxConflicts) {
          conflicts += 1;
          continue reread;
        }
        throw error;
      }
    }
  }
}

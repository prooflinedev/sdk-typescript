import type { ListServiceAccountsParameters } from "./operations.js";
import type { components } from "./schema.js";
import { ProoflineError, requireUuid } from "./transport.js";

export type ServiceAccount =
  components["schemas"]["ServiceAccountInventoryItem"];
type ServiceAccountPage = components["schemas"]["ServiceAccountInventoryPage"];
type ServiceAccountKey = components["schemas"]["ServiceAccountKeyMetadata"];
type ServiceAccountGrant =
  components["schemas"]["ServiceAccountRepositoryAccess"];

export interface IterServiceAccountsParameters {
  path: ListServiceAccountsParameters["path"];
  query?: Omit<NonNullable<ListServiceAccountsParameters["query"]>, "cursor">;
}

export interface IterServiceAccountsOptions {
  maxPages?: number;
  maxItems?: number;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CURSOR_BYTES = 8_192;
const GRANT_ACCESS = new Set(["READ", "WRITE"]);

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

function paginationLimit(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:pagination-limit", detail);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

function validServiceAccountCursor(cursor: unknown): cursor is string {
  if (typeof cursor !== "string" || !cursor || cursor.length > MAX_CURSOR_BYTES)
    return false;
  const bytes = new TextEncoder().encode(cursor);
  return (
    bytes.length <= MAX_CURSOR_BYTES &&
    !/[\p{White_Space}\uFEFF]/u.test(cursor) &&
    !bytes.some((byte) => byte < 0x20 || byte === 0x7f)
  );
}

function integerLimit(value: number, name: string, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max)
    throw new TypeError(`${name} must be an integer from 1 to ${max}`);
  return value;
}

function optionalNullableString(value: unknown): boolean {
  return value === undefined || value === null || typeof value === "string";
}

function validateKeyMetadata(raw: unknown): ServiceAccountKey {
  if (
    !isObject(raw) ||
    !isUuid(raw.id) ||
    typeof raw.created_at !== "string" ||
    typeof raw.expires_at !== "string" ||
    !optionalNullableString(raw.last_used_at) ||
    !optionalNullableString(raw.revoked_at)
  )
    throw protocol("a service account key record is malformed");
  return {
    id: raw.id,
    created_at: raw.created_at,
    expires_at: raw.expires_at,
    ...(raw.last_used_at !== undefined
      ? { last_used_at: raw.last_used_at as string | null }
      : {}),
    ...(raw.revoked_at !== undefined
      ? { revoked_at: raw.revoked_at as string | null }
      : {}),
  };
}

function validateRepositoryGrant(raw: unknown): ServiceAccountGrant {
  if (
    !isObject(raw) ||
    !isUuid(raw.id) ||
    !isUuid(raw.repository_id) ||
    typeof raw.access !== "string" ||
    !GRANT_ACCESS.has(raw.access)
  )
    throw protocol("a service account repository grant record is malformed");
  return {
    id: raw.id,
    repository_id: raw.repository_id,
    access: raw.access as ServiceAccountGrant["access"],
  };
}

function validateServiceAccountItem(raw: unknown): ServiceAccount {
  if (
    !isObject(raw) ||
    !isUuid(raw.id) ||
    typeof raw.name !== "string" ||
    typeof raw.enabled !== "boolean" ||
    !Array.isArray(raw.keys) ||
    !Array.isArray(raw.repository_grants)
  )
    throw protocol("a service account inventory item is malformed");
  return {
    id: raw.id,
    name: raw.name,
    enabled: raw.enabled,
    keys: raw.keys.map(validateKeyMetadata),
    repository_grants: raw.repository_grants.map(validateRepositoryGrant),
  };
}

function validateServiceAccountPage(raw: unknown): {
  items: ServiceAccount[];
  nextCursor: string | null;
} {
  if (
    !isObject(raw) ||
    !Array.isArray(raw.items) ||
    (raw.next_cursor !== undefined &&
      raw.next_cursor !== null &&
      typeof raw.next_cursor !== "string")
  )
    throw protocol("the service account page has no typed collection metadata");
  const nextCursor = raw.next_cursor ?? null;
  if (nextCursor !== null && !validServiceAccountCursor(nextCursor))
    throw protocol("the service account page has a malformed next_cursor");
  return {
    items: raw.items.map(validateServiceAccountItem),
    nextCursor,
  };
}

interface PendingAccount {
  idKey: string;
  account: ServiceAccount;
  seenKeyIds: Set<string>;
  seenGrantIds: Set<string>;
}

function createPending(item: ServiceAccount): PendingAccount {
  const seenKeyIds = new Set<string>();
  const keys: ServiceAccountKey[] = [];
  for (const key of item.keys) {
    const keyId = key.id.toLowerCase();
    if (seenKeyIds.has(keyId))
      throw protocol("a service account contains duplicate key identities");
    seenKeyIds.add(keyId);
    keys.push(key);
  }
  const seenGrantIds = new Set<string>();
  const grants: ServiceAccountGrant[] = [];
  for (const grant of item.repository_grants) {
    const grantId = grant.id.toLowerCase();
    if (seenGrantIds.has(grantId))
      throw protocol(
        "a service account contains duplicate repository grant identities",
      );
    seenGrantIds.add(grantId);
    grants.push(grant);
  }
  return {
    idKey: item.id.toLowerCase(),
    account: {
      id: item.id,
      name: item.name,
      enabled: item.enabled,
      keys,
      repository_grants: grants,
    },
    seenKeyIds,
    seenGrantIds,
  };
}

function appendToPending(pending: PendingAccount, item: ServiceAccount): void {
  if (
    item.name !== pending.account.name ||
    item.enabled !== pending.account.enabled
  )
    throw protocol("service account metadata changed across pages");
  for (const key of item.keys) {
    const keyId = key.id.toLowerCase();
    if (pending.seenKeyIds.has(keyId))
      throw protocol("a service account contains duplicate key identities");
    pending.seenKeyIds.add(keyId);
    pending.account.keys.push(key);
  }
  for (const grant of item.repository_grants) {
    const grantId = grant.id.toLowerCase();
    if (pending.seenGrantIds.has(grantId))
      throw protocol(
        "a service account contains duplicate repository grant identities",
      );
    pending.seenGrantIds.add(grantId);
    pending.account.repository_grants.push(grant);
  }
}

export async function* iterServiceAccounts(
  fetchPage: (
    parameters: ListServiceAccountsParameters,
  ) => Promise<ServiceAccountPage>,
  parameters: IterServiceAccountsParameters,
  options: IterServiceAccountsOptions = {},
): AsyncGenerator<ServiceAccount> {
  if (options === null || typeof options !== "object" || Array.isArray(options))
    throw new TypeError("options must be an object");
  const maxPages = integerLimit(options.maxPages ?? 100, "maxPages", 1_000);
  const maxItems = integerLimit(
    options.maxItems ?? 10_000,
    "maxItems",
    100_000,
  );
  const orgId = parameters?.path?.org_id;
  requireUuid(orgId, "path.org_id");

  // Snapshot caller inputs so mid-iteration mutations cannot change later pages.
  const rawQuery = parameters?.query as Record<string, unknown> | undefined;
  if (rawQuery != null && !isObject(rawQuery))
    throw new TypeError("query must be an object");
  if (rawQuery != null && rawQuery.cursor != null)
    throw new TypeError(
      "iterServiceAccounts does not accept query.cursor because a raw cursor can start mid-account; omit query.cursor or use listServiceAccounts for raw page reads",
    );
  const limit = (rawQuery?.limit ?? null) as number | null;
  if (
    limit !== null &&
    (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
  )
    throw new TypeError("query.limit must be an integer from 1 to 100");

  const seenCursors = new Set<string>();
  let cursor: string | null = null;
  let pending: PendingAccount | null = null;
  let lastEmittedIdKey: string | null = null;
  let yieldedCount = 0;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const query: NonNullable<ListServiceAccountsParameters["query"]> = {
      cursor,
      limit,
    };
    const rawPage = await fetchPage({
      path: { org_id: orgId },
      query,
    });
    const { items, nextCursor } = validateServiceAccountPage(rawPage);
    if (nextCursor !== null && seenCursors.has(nextCursor))
      throw protocol("the service account inventory has no advancing cursor");

    // Validate ordering, metadata consistency, and duplicates across the entire
    // page before yielding so a malformed page never emits partial records.
    const completedOnPage: ServiceAccount[] = [];
    let workingPending: PendingAccount | null = pending;
    let workingLastEmitted: string | null = lastEmittedIdKey;

    for (const item of items) {
      const idKey = item.id.toLowerCase();
      if (workingPending === null) {
        if (workingLastEmitted !== null && idKey <= workingLastEmitted)
          throw protocol("service accounts must appear in ascending ID order");
        workingPending = createPending(item);
      } else if (idKey === workingPending.idKey) {
        appendToPending(workingPending, item);
      } else if (idKey > workingPending.idKey) {
        completedOnPage.push(workingPending.account);
        workingLastEmitted = workingPending.idKey;
        workingPending = createPending(item);
      } else {
        throw protocol("service accounts must appear in ascending ID order");
      }
    }

    pending = workingPending;
    lastEmittedIdKey = workingLastEmitted;

    for (const account of completedOnPage) {
      if (yieldedCount >= maxItems)
        throw paginationLimit(
          `Service account pagination stopped at maxItems=${maxItems} with more service accounts remaining.`,
        );
      yieldedCount += 1;
      yield account;
    }

    if (nextCursor === null) {
      if (pending !== null) {
        if (yieldedCount >= maxItems)
          throw paginationLimit(
            `Service account pagination stopped at maxItems=${maxItems} with more service accounts remaining.`,
          );
        const finalAccount = pending.account;
        pending = null;
        yieldedCount += 1;
        yield finalAccount;
      }
      return;
    }

    // If maxItems is already reached and a buffered account exists, avoid an
    // unnecessary network round-trip because at least one more account remains.
    if (yieldedCount >= maxItems && pending !== null)
      throw paginationLimit(
        `Service account pagination stopped at maxItems=${maxItems} with more service accounts remaining.`,
      );

    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  // Never yield an incomplete boundary account when maxPages is exhausted.
  throw paginationLimit(
    `Service account pagination stopped at maxPages=${maxPages} with more pages remaining.`,
  );
}

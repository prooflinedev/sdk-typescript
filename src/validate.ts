// Client-side checks for MCP tool arguments. Each limit comes from Proofline's published MCP
// tools reference. A call the server would refuse on its arguments alone is rejected with a
// `TypeError` before the MCP handshake, so it spends no request, no rate allowance and no model
// credits.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FULL_SHA = /^[0-9a-fA-F]{40}$/;
const FULL_PATH = /^([A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+$/;
const OWNER_NAME = /^[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;

/** Characters are code points, which is how the tools count them. */
export function characters(text: string): number {
  let count = 0;
  for (const _ of text) count += 1;
  return count;
}

export function uuid(name: string, value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new TypeError(`${name} must be a UUID`);
  return value;
}

/** An omitted optional UUID stays omitted. */
export function optionalUuid(name: string, value: unknown): void {
  if (value !== undefined) uuid(name, value);
}

export function commitSha(name: string, value: unknown): string {
  if (typeof value !== "string" || !FULL_SHA.test(value))
    throw new TypeError(`${name} must be a full 40-character hexadecimal SHA`);
  return value;
}

/** A repository path with optional subgroups, at most 1,024 characters. */
export function repositoryPath(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 1024 ||
    !FULL_PATH.test(value)
  )
    throw new TypeError(
      "repository must be a full path such as owner/name of at most 1,024 characters",
    );
  return value;
}

/** A repository as `owner/name`, which `list_open_findings` requires. */
export function ownerName(value: unknown): string {
  if (typeof value !== "string" || !OWNER_NAME.test(value))
    throw new TypeError("repository must be owner/name");
  return value;
}

export function positiveInteger(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new TypeError(`${name} must be an integer of at least 1`);
  return value;
}

export function boundedText(name: string, value: unknown, max: number): string {
  if (
    typeof value !== "string" ||
    characters(value) < 1 ||
    characters(value) > max
  )
    throw new TypeError(`${name} must be 1 to ${max} characters`);
  return value;
}

export function distinctUuids(
  name: string,
  value: unknown,
  max: number,
): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > max)
    throw new TypeError(`${name} must list 1 to ${max} UUIDs`);
  for (const item of value) uuid(`${name} item`, item);
  if (
    new Set(value.map((item: string) => item.toLowerCase())).size !==
    value.length
  )
    throw new TypeError(`${name} must not repeat an ID`);
  return value;
}

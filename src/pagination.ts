import { ProoflineError } from "./transport.js";

/** A page of a cursor-paged collection, as every public `list*` operation returns it. */
export interface CursorPage<Item> {
  items: Item[];
  /** Null or absent on the last page. */
  next_cursor?: string | null;
  /** Review pages also say whether more items follow. */
  truncated?: boolean;
}

/** Parameters of a `list*` operation that accepts the previous page's cursor. */
export interface CursorParameters {
  query?: { cursor?: string | null } | undefined;
}

export interface PaginateOptions {
  /** Pages to read before raising `urn:proofline:sdk:pagination-limit`. Defaults to 100. */
  maxPages?: number;
  /** Items to yield before raising `urn:proofline:sdk:pagination-limit`. Defaults to 10,000. */
  maxItems?: number;
}

function protocol(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:invalid-response", detail);
}

// A caller's bound, not a server fault: the collection continues past it.
function paginationLimit(detail: string): ProoflineError {
  return new ProoflineError(0, "urn:proofline:sdk:pagination-limit", detail);
}

function positiveInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value <= 0)
    throw new TypeError(`${name} must be a positive integer`);
  return value;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Reads every page of a cursor-paged collection and yields its items in order.
 *
 * Each page is checked before any of its items are yielded, so a page with a
 * malformed envelope or a cursor that does not advance raises
 * `urn:proofline:sdk:invalid-response` without exposing a partial page.
 */
export async function* paginate<Parameters extends CursorParameters, Item>(
  read: (parameters: Parameters) => Promise<CursorPage<Item>>,
  parameters: Parameters,
  options: PaginateOptions = {},
): AsyncGenerator<Item> {
  const maxPages = positiveInteger(options.maxPages ?? 100, "maxPages");
  const maxItems = positiveInteger(options.maxItems ?? 10_000, "maxItems");
  // The caller's objects can change while an item is yielded, so every page
  // is requested with copies taken before the first request.
  const { path } = parameters as { path?: unknown };
  const snapshot = {
    ...parameters,
    ...(isObject(path) ? { path: { ...path } } : {}),
  };
  const query = { ...parameters.query };
  let cursor = query.cursor ?? null;
  // The starting cursor counts as seen, so a server that returns it again is a cycle.
  const seen = new Set<string>(cursor === null ? [] : [cursor]);
  let count = 0;
  for (let index = 0; index < maxPages; index += 1) {
    const page: unknown = await read({
      ...snapshot,
      query: { ...query, cursor },
    } as Parameters);
    if (
      !isObject(page) ||
      !Array.isArray(page.items) ||
      (page.next_cursor !== undefined &&
        page.next_cursor !== null &&
        typeof page.next_cursor !== "string") ||
      (page.truncated !== undefined && typeof page.truncated !== "boolean")
    )
      throw protocol("the page has no typed collection metadata");
    const next = page.next_cursor ?? null;
    if (page.truncated === false && next !== null)
      throw protocol("the page has an unexpected continuation cursor");
    if (page.truncated === true && next === null)
      throw protocol("the page says more items follow but has no cursor");
    if (next !== null && (!next || seen.has(next)))
      throw protocol("the collection has no advancing cursor");
    for (const item of page.items as Item[]) {
      if (count >= maxItems)
        throw paginationLimit("the collection exceeds maxItems");
      count += 1;
      yield item;
    }
    if (next === null) return;
    seen.add(next);
    cursor = next;
  }
  throw paginationLimit("the collection exceeds maxPages");
}

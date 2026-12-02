import type { RuntimeItem } from "@flow-state-dev/core/internal";
import type {
  ActiveRequestEntry,
  ActiveRequestRegistry,
  RequestRecord,
  SessionRecord
} from "./types";

// FIX-1010.
/**
 * Request list-filter predicate for `status` and `sessionId`. A
 * single value matches by equality; an array matches set membership, which is
 * what lets "does any non-terminal run exist" (or "which of these runs are
 * unfinished") be one read instead of one per member. An absent filter passes
 * everything; an empty array passes nothing.
 *
 * The in-memory and filesystem stores call this directly; the SQL adapters
 * mirror it as `col = ?` / `col IN (…)` because the filter has to be a SQL
 * clause there.
 */
export function matchesMembership<T>(
  filter: T | readonly T[] | undefined,
  value: T | undefined
): boolean {
  if (filter === undefined) return true;
  if (Array.isArray(filter)) return (filter as readonly (T | undefined)[]).includes(value);
  return value === filter;
}

export function applyOffsetLimit<TValue>(
  values: TValue[],
  options: { offset?: number; limit?: number } | undefined
): TValue[] {
  const offset = Math.max(0, options?.offset ?? 0);
  const limit = options?.limit;
  const sliced = values.slice(offset);

  if (limit === undefined) {
    return sliced;
  }

  return sliced.slice(0, Math.max(0, limit));
}

// FIX-438.
/**
 * Backfill `source` on records persisted before the field existed.
 * New writes always carry it; this guard runs at every read site so callers
 * see a complete record without having to re-handle the historical default.
 */
export function withRequestSourceDefault<T extends RequestRecord | undefined>(
  record: T
): T {
  if (record === undefined) return record;
  if (typeof (record as RequestRecord).source === "string") return record;
  return { ...(record as RequestRecord), source: "http" } as T;
}

// FIX-1026.
/**
 * Force a request record's `abortRequested` to the value already stored,
 * whatever the incoming record says.
 *
 * The single helper behind `RequestStore.set`'s rule that the flag is off its
 * write surface in both directions. Adapters call it on the value they are
 * about to persist, passing the stored flag they just read; `undefined` drops
 * the key so a record that never carried it does not gain one.
 *
 * Kept here rather than inlined per adapter so the four implementations cannot
 * drift into three subtly different readings of "ignores".
 */
export function withStoredAbortRequested<T extends RequestRecord>(
  value: T,
  stored: boolean | undefined
): T {
  if (stored === undefined) {
    if (value.abortRequested === undefined) return value;
    const { abortRequested: _dropped, ...rest } = value;
    return rest as T;
  }
  if (value.abortRequested === stored) return value;
  return { ...value, abortRequested: stored };
}

// FIX-2942.
/** The session record fields a birth writes once and every later `set` keeps: {@link withWriteOnceSessionFields}. */
const WRITE_ONCE_SESSION_FIELDS = ["incarnationToken"] as const;

/**
 * Force a session record's write-once fields ({@link WRITE_ONCE_SESSION_FIELDS}:
 * its `incarnationToken`) to the values already stored, whatever the incoming
 * record says: the rule that keeps them as its birth wrote them. A write that
 * omits one keeps the stored one, and one that carries another (a stale
 * snapshot of an earlier session written over one reborn under the same id)
 * cannot change it. With none stored, the incoming value is written as it is:
 * that is how a birth sets it.
 *
 * The memory and filesystem session stores call it inside their write; the
 * SQL adapters keep the same rule inside the write statement
 * (`writeOnceJsonKeys`), since a read before their write protects nothing
 * across connections.
 */
export function withWriteOnceSessionFields<T extends SessionRecord>(
  value: T,
  stored: SessionRecord | undefined
): T {
  let kept = value;
  for (const field of WRITE_ONCE_SESSION_FIELDS) {
    const was = stored?.[field] ?? undefined;
    if (was !== undefined && kept[field] !== was) kept = { ...kept, [field]: was };
  }
  return kept;
}

export function withActiveRequestSourceDefault<T extends ActiveRequestEntry | undefined>(
  entry: T
): T {
  if (entry === undefined) return entry;
  if (typeof (entry as ActiveRequestEntry).source === "string") return entry;
  return { ...(entry as ActiveRequestEntry), source: "http" } as T;
}

// BP-030; FIX-999.
/**
 * Read a request registry's cross-process sharedness declaration, fail-closed.
 *
 * An adapter compiled against the contract before the declaration existed
 * reports `undefined`, and this returns `false` for it — an `== null` guard. The direction matters: liveness answers "is this request
 * running?" from registry entries, and on a per-process registry another
 * process's healthy request is simply absent. Guessing `true` would report live
 * work dead, which is the answer that causes double execution. Guessing `false`
 * only refuses the verb, which an operator can see.
 */
export function isRegistrySharedAcrossProcesses(
  registry: Pick<ActiveRequestRegistry, "sharedAcrossProcesses">
): boolean {
  return registry.sharedAcrossProcesses === true;
}

/**
 * Guard the depth of a field path for `patchField` / `deleteField`.
 *
 * Both the in-memory and filesystem stores support depth-1 and depth-2 paths
 * only; anything else is a caller bug, so it throws rather than writing a
 * shape the store cannot read back.
 */
export function assertMaxDepthTwo(path: string[], verb: string): void {
  if (path.length < 1 || path.length > 2) {
    throw new Error(
      `${verb} supports depth-1 or depth-2 paths; received path of length ${path.length}`
    );
  }
}

// FIX-1735.
/**
 * A full-record `set` whose record carries no `items` keeps the items the
 * store holds, on the stores that keep items on the record
 * (in-memory, filesystem). A state write in the middle of a run is built from
 * a snapshot that predates the items persisted since, so it leaves `items`
 * off rather than replace them; the SQL adapters keep items out of `set`
 * entirely, so the same write leaves theirs alone too. A record that does
 * carry `items` still replaces them.
 */
export function withHeldItems<T extends RequestRecord>(
  value: T,
  held: RuntimeItem[] | undefined
): T {
  if (value.items !== undefined || held === undefined) return value;
  return { ...value, items: held };
}

// FIX-811.
/**
 * Union two item logs by `id`, last write wins per id, in order: `prior` keeps
 * its positions and ids new in `next` append in `next`'s order. The
 * `RequestStore.persistItems` merge contract, shared by the runtime's
 * terminal write of a same-request continuation and the stores that hold
 * items on the record (in-memory, filesystem); the SQL adapters do the same
 * with an UPSERT.
 */
export function mergeItemsById<TItem extends RuntimeItem>(
  prior: readonly TItem[],
  next: readonly TItem[]
): TItem[] {
  const byId = new Map<string, TItem>();
  for (const item of prior) byId.set(item.id, item);
  for (const item of next) byId.set(item.id, item);
  return [...byId.values()];
}

/**
 * Column values for an `active_requests` row, in the SQL adapters' column
 * order: request_id, flow_kind, flow_id, action_name, session_id, user_id,
 * org_id, tenant_id, source, input, metadata, started_at, last_heartbeat_at,
 * queued_at.
 */
export function serializeActiveRequestRow(entry: ActiveRequestEntry): unknown[] {
  return [
    entry.requestId,
    entry.flowKind,
    entry.flowId ?? null,
    entry.actionName,
    entry.sessionId ?? null,
    entry.userId,
    entry.orgId ?? null,
    entry.tenantId ?? null,
    entry.source,
    entry.input !== undefined ? JSON.stringify(entry.input) : null,
    entry.metadata !== undefined ? JSON.stringify(entry.metadata) : null,
    entry.startedAt,
    entry.lastHeartbeatAt,
    entry.queuedAt ?? null
  ];
}

/**
 * Read an `active_requests` row (snake_case columns) back into an entry, for
 * the SQL adapters. Timestamps go through `Number()` so a driver that returns
 * BIGINT as a string reads the same as one that returns a number.
 */
export function deserializeActiveRequestRow(row: Record<string, unknown>): ActiveRequestEntry {
  // Pre-FIX-438 rows that haven't been migrated read back without a
  // `source` column (or an empty one); default to the HTTP transport. The
  // schema migration adds the column with a NOT NULL DEFAULT, so once a
  // database has been touched by the new code path this fallback is unreachable.
  const source =
    typeof row.source === "string" && row.source.length > 0
      ? (row.source as string)
      : "http";

  const entry: ActiveRequestEntry = {
    requestId: row.request_id as string,
    flowKind: row.flow_kind as string,
    actionName: row.action_name as string,
    userId: row.user_id as string,
    source,
    startedAt: Number(row.started_at),
    lastHeartbeatAt: Number(row.last_heartbeat_at)
  };

  if (row.flow_id !== null && row.flow_id !== undefined) {
    entry.flowId = row.flow_id as string;
  }
  if (row.session_id !== null) {
    entry.sessionId = row.session_id as string;
  }
  if (row.org_id !== null) {
    entry.orgId = row.org_id as string;
  }
  if (row.tenant_id !== null && row.tenant_id !== undefined) {
    entry.tenantId = row.tenant_id as string;
  }
  if (row.input !== null) {
    entry.input = JSON.parse(row.input as string);
  }
  if (row.metadata !== null) {
    entry.metadata = JSON.parse(row.metadata as string);
  }
  // Pre-FIX-999 rows have no `queued_at`; absent means claimed, which is how
  // every such row behaved before the field existed. Left undefined rather than
  // defaulted so the sweeper's `!= null` guard sees the legacy shape unchanged.
  if (row.queued_at !== null && row.queued_at !== undefined) {
    entry.queuedAt = Number(row.queued_at);
  }

  return entry;
}

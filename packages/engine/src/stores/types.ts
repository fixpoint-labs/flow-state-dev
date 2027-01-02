import type {
  JournalEntry,
  RequestStatus,
  SequencerCheckpoint,
  PendingUserSuspension,
  PendingUserSuspensionQuery,
  SuspensionFilter,
  SuspensionRecord
} from "@flow-state-dev/core/types";
import type { JsonObject, ModelUsageEntry } from "@flow-state-dev/core/types";
import type { FileContent } from "@flow-state-dev/core/items";
import type { HarnessRunSpend } from "@flow-state-dev/core/harness";
import type { ExpectedVersion } from "@flow-state-dev/core/helpers";
import type {
  BlockTraceItem,
  RequestStreamEvent,
  RouterDecisionItem,
  StateSnapshotItem
} from "@flow-state-dev/core/items";
import type { RuntimeItem } from "@flow-state-dev/core/internal";
import type { Lease, LeaseOptions } from "../durability/types";
import type { DeliveryOrigin } from "../execution/delivery-origin";
import type { ChangeBus } from "../bus/types";
import type { BlobStore } from "../blobs/types";

export type { RequestStatus };

export type ScopeRecordBase<TState extends JsonObject = JsonObject> = {
  id: string;
  state: TState;
  version: number;
  createdAt: number;
  updatedAt: number;
};

export type SessionRecord<TState extends JsonObject = JsonObject> = ScopeRecordBase<TState> & {
  flowKind: string;
  /**
   * The exact `id` of the flow instance this session was created under.
   * `== null` on a record written before the field existed: resolve the owner
   * through `context/record-owner.ts`, never by reading this directly.
   * {@link SessionRecord.flowKind} is the definition's kind, for grouping only.
   */
  flowId?: string;
  userId: string;
  orgId?: string;
  /**
   * Bare tenant id, for cross-reference and `SessionListOptions.tenantId`
   * filtering; the record's `id` is already tenant-namespaced
   * (`${tenantId}:${sessionId}`). Undefined for single-tenant sessions.
   */
  tenantId?: string;
  /**
   * Bare id of the parent session. `== null` means top-level (a store that
   * nulls absent keys returns `null`). Not tenant-namespaced, like
   * {@link RequestRecord.sessionId}: conjoin `tenantId` in the list filter.
   */
  parentSessionId?: string;
  /**
   * The lineage this session belongs to: the address its `sharedToLineage`
   * resources store under. Minted when a root session's record is created and
   * inherited unchanged by every descendant, so a deleted session id that is
   * recreated gets a new lineage. A record without one is its own lineage,
   * keyed by its session storage key (`resolveLineageId`).
   */
  lineageId?: string;
  /**
   * A random token minted once per birth (`birthSession`). It tells two
   * incarnations of one session id apart when their birth time and lineage
   * match. `set` keeps the stored value whatever a later write carries.
   * `== null` on a record written before the field: see `sameSessionIncarnation`.
   */
  incarnationToken?: string;
  /**
   * Human-readable name for the work a child session was dispatched for,
   * stamped by `context/create-request-host.ts` from the key the child was
   * derived from, never from caller-supplied {@link SessionRecord.metadata}.
   * `== null` means unlabelled.
   *
   * Display only, as is {@link SessionRecord.coordinate}: never read either for
   * routing, authorization, adoption or identity. `evaluateAdoption` and the
   * `key-occupied` refusal (`context/dispatch-run.ts`) decide those.
   */
  topic?: string;
  /**
   * Which entry a child was dispatched for, as `<type>:<target>`. Absent on a
   * session nothing dispatched. Display only: see {@link SessionRecord.topic}.
   */
  coordinate?: string;
  title?: string;
  description?: string;
  tags?: string[];
  resources?: Record<string, JsonObject>;
  metadata?: Record<string, unknown>;
  latestRequestId?: string;
  journal: JournalEntry[];
};

export type RequestRecord<TState extends JsonObject = JsonObject> = ScopeRecordBase<TState> & {
  flowKind: string;
  /** The owning flow instance's id. See {@link SessionRecord.flowId}. */
  flowId?: string;
  actionName: string;
  userId: string;
  sessionId?: string;
  orgId?: string;
  /**
   * Bare tenant id this request ran under. Cross-turn history is isolated by
   * filtering `request.list` with `sessionRequestScope`, not by namespacing
   * `sessionId`. Undefined for single-tenant requests.
   */
  tenantId?: string;
  /**
   * The resolver identity that produced the request's principal
   * (`Principal.resolvedBy`). `== null` → none: a run from this record
   * reaches no target whose flow has a resolver of its own.
   */
  resolvedBy?: string;
  /**
   * Which request this record is, among every request that has held its id: a
   * random token minted when the record is created and kept by every later
   * write. A request id is caller-chosen and reusable, and `createdAt` can
   * collide within a millisecond, so anything that must not carry over to a
   * reused id keys on this.
   *
   * Absent on older records: read it through `resolveRequestIncarnation`
   * (`stores/scope-keys.ts`). Blocks see it as `ctx.request.incarnation`.
   */
  incarnation?: string;
  /**
   * The inbound transport that produced this request, from
   * `InboundRequestEnvelope.source`. Open string; known values: `http`, `mcp`,
   * `webhook`, `scheduled`, `notification`.
   */
  source: string;
  status: RequestStatus;
  startedAtMs: number;
  /**
   * The first past turn this request's history window held, when earlier turns
   * had fallen out of it; a screen draws its divider before that request.
   * `== null` when every earlier turn was in the window.
   */
  historyStart?: { requestId: string };
  completedAtMs?: number;
  /**
   * When the run finished writing under this id: its last write, after
   * `requestFinished`. `== null` while it is running, or when it died before
   * stamping (the stale-request sweep stamps a dead one). Session retention
   * deletes a request only once this is set, so a late write cannot land under
   * an id that has been freed and reused.
   */
  finalizedAtMs?: number | null;
  /**
   * Whether the run keeps heartbeating from its terminal write until it stamps
   * `finalizedAtMs`. Only then does a stale active-request entry mean the run
   * died in its tail, so the stale-request sweep stamps no other record.
   * `false` when heartbeats are off (`request.heartbeatIntervalMs: 0`) or on a
   * failure path, which stops beating before `requestFinished`.
   */
  heartbeatsUntilFinalized?: boolean;
  failedAtMs?: number;
  metadata?: Record<string, unknown>;
  input?: unknown;
  /**
   * The files the person's message carried, in reference form, as the parse
   * step checked them. Backs `ctx.request.attachments`. `== null` means none.
   */
  attachments?: FileContent[];
  /**
   * The request's item log, trace rows included. Adapters that store items
   * separately may leave this `undefined` on `list()` results unless
   * `RequestListOptions.withItems` is true.
   */
  items?: RuntimeItem[];
  interruptedAt?: number;
  /**
   * Whether cancellation has been requested. Read it with `=== true`.
   *
   * {@link RequestStore.set} ignores this field in both directions, because
   * full-record writers spread a snapshot that may predate the flag. Write it
   * with {@link RequestStore.setFieldsIfStatus}; read it cheaply with
   * {@link RequestStore.isAbortRequested}.
   */
  abortRequested?: boolean;
  abortedAt?: number;
  /**
   * What the action came to, written in the same record write as the final
   * status. Built only by `buildRequestActionResult`. The engine never
   * interprets it.
   *
   * When `== null`, the status says why: `completed`, `incomplete` or `failed`
   * means none was recorded, `aborted` or `interrupted` never carries one, and
   * `in_progress` or `suspended` is not finished yet.
   */
  result?: RequestActionResult;
  /**
   * What the request's model calls spent before its current run, by model.
   * Written when the request suspends, or when its client went away and that
   * run handed the spend on. A resume or continuation starts its ledger from
   * it, so `ctx.request.tokenUsage` and the action's token budget cover the
   * whole request; a request-end hook still gets only what each run spent.
   */
  spentByModel?: Record<string, ModelUsageEntry>;
  /**
   * The last item index {@link RequestRecord.spentByModel} accounts for. A
   * continuation after the process died counts the usage on block traces past
   * it. Absent: every trace in the log counts.
   */
  spentThroughItemIndex?: number;
  /**
   * The harness runs the request had spent when {@link RequestRecord.spentByModel}
   * was written, as each was last reported. A resume or continuation starts
   * its ledger's total from them. Absent: none is carried.
   */
  spentHarnessRuns?: HarnessRunSpend[];
};

/**
 * A request's action result, as its record stores it: the same keys as
 * `ExecutionResult`'s `output` and `error`, with `output` a JSON copy (a `Date`
 * becomes its ISO string; keys whose value is `undefined` are left out).
 *
 * | Request ended | `result` |
 * |---|---|
 * | `completed` / `incomplete` | `{ output }`; `{}` when the action returned nothing |
 * | `failed` | `{ error }`, plus `output` when a completion hook failed the request after the action answered; `{}` when the writer had no cause |
 * | any of those, output not storable as JSON | `outputNotRecorded: true` in place of `output` |
 * | `aborted` / `interrupted` / `suspended` | absent |
 */
export type RequestActionResult = {
  /** The action block's own return value, stored as JSON. */
  output?: unknown;
  /**
   * The action returned a value JSON cannot hold (a `BigInt`, a cycle) or would
   * silently change (`NaN`, `±Infinity`, a function or symbol, an `undefined`
   * array slot, a `Map`, `Set`, `Error` or other built-in container), so only
   * the value was dropped. Distinct from `{}`: the action returned nothing.
   */
  outputNotRecorded?: true;
  /** Why the request failed, normalized as `FlowError`'s `code` and `message`. */
  error?: { code: string; message: string };
};

/**
 * Fields {@link RequestStore.setFieldsIfStatus} may write: the plain parts of
 * the record body. Left out are identity and CAS bookkeeping, `state` (it has
 * the delta verbs), `items` (written with `persistItems`), `updatedAt` (its own
 * argument), and the access-path fields SQL adapters copy into columns.
 *
 * `status` and `result` are writable only together, as a
 * {@link ConditionalStatusTransition}, so a final status always lands with the
 * result built for it.
 */
export type ConditionalRequestFields =
  | (ConditionalRequestBodyFields & { status?: never; result?: never })
  | (ConditionalRequestBodyFields & ConditionalStatusTransition);

/** The record-body half of {@link ConditionalRequestFields}. */
type ConditionalRequestBodyFields = Partial<
  Omit<
    RequestRecord,
    | "id"
    | "version"
    | "createdAt"
    | "incarnation"
    | "updatedAt"
    | "state"
    | "items"
    | "result"
    | "status"
    | "flowKind"
    | "flowId"
    | "userId"
    | "sessionId"
    | "orgId"
    | "tenantId"
  >
>;

/**
 * A status change a {@link RequestStore.setFieldsIfStatus} write may carry.
 * Build it with `settledRecordFields`, which pairs a status with its result. A
 * `result` of `undefined` removes any stored result. Adapters that index
 * `status` in a column update the column in the same write.
 */
export type ConditionalStatusTransition = {
  status: RequestStatus;
  result: RequestActionResult | undefined;
};

/**
 * Outcome of {@link RequestStore.setFieldsIfStatus}. `status` is the one found
 * in the same atomic step that evaluated the predicate.
 *
 * | `applied` | `status` | Meaning |
 * |---|---|---|
 * | `true` | the matched status | The predicate held and the fields were written |
 * | `false` | the status found | A record exists but its status is outside the predicate |
 * | `false` | `undefined` | No record exists at this id |
 */
export type ConditionalWriteResult = {
  applied: boolean;
  status?: RequestStatus;
};

export type UserRecord<TState extends JsonObject = JsonObject> = ScopeRecordBase<TState> & {
  userId: string;
  resources?: Record<string, JsonObject>;
};

export type OrgRecord<TState extends JsonObject = JsonObject> = ScopeRecordBase<TState> & {
  orgId: string;
  userId?: string;
  resources?: Record<string, JsonObject>;
};

/**
 * Which sessions a listing returns, by parentage:
 *
 * - `"top-level"`: only sessions with no parent. The default.
 * - `"all"`: every session, parented or not.
 * - `{ parentOf }`: only the children of that one session.
 */
export type SessionParentage = "top-level" | "all" | { parentOf: string };

export type SessionListOptions = {
  /** Broad administrative grouping by definition kind. Not ownership. */
  flowKind?: string;
  /**
   * Exact-owner filter: only records stamped with this flow instance id. A
   * record with no `flowId` never matches.
   */
  flowId?: string;
  userId?: string;
  /** Tenant filter, with the present-vs-absent semantics of {@link RequestListOptions.tenantId}. */
  tenantId?: string;
  /** Org filter, with the present-vs-absent semantics of {@link RequestListOptions.tenantId}. */
  orgId?: string;
  /**
   * Parentage filter. Omitting it narrows to `"top-level"`, unlike `tenantId`,
   * whose absence widens: an unfiltered list must not show child sessions
   * beside the user's own. Pass `"all"` for every session.
   */
  parentage?: SessionParentage;
  /**
   * Exact-match filter on top-level session-state fields: every entry's
   * `state[field]` must equal that string. Absent applies no filter. The list
   * route admits only the flow's readonly state fields. An adapter filters in
   * its query, never after it. Field names are plain identifiers.
   */
  state?: Readonly<Record<string, string>>;
  /**
   * Sort key, descending. `"updatedAt"` is the default. `"createdAt"` orders by
   * `(createdAt, id)`, both immutable: use it for paging, since a run starting
   * on a session rewrites its `updatedAt` and can move it across a page
   * boundary, skipping one record and repeating another. A record created
   * mid-walk still shifts later pages by one.
   */
  orderBy?: "updatedAt" | "createdAt";
  limit?: number;
  offset?: number;
};

export type RequestListOptions = {
  /** Broad administrative grouping by definition kind. Not ownership. */
  flowKind?: string;
  /** Exact-owner filter; see {@link SessionListOptions.flowId}. */
  flowId?: string;
  /**
   * Session filter: a single id by equality, an array by set membership. An
   * empty array matches nothing.
   */
  sessionId?: string | readonly string[];
  userId?: string;
  /**
   * Tenant filter. When the key is present on the options object, an explicit
   * `undefined` included, the store exact-matches it, and `undefined` matches
   * only records with no tenant. When the key is absent, no tenant filter
   * applies. Tenant and no-tenant records can share a bare `sessionId`, so a
   * tenant-isolated read always passes the key.
   */
  tenantId?: string;
  /** Org filter, with the present-vs-absent semantics of `tenantId`. */
  orgId?: string;
  /**
   * Status filter: a single status by equality, an array by set membership. An
   * empty array matches nothing.
   */
  status?: RequestStatus | readonly RequestStatus[];
  limit?: number;
  offset?: number;
  /**
   * Sort key, descending. `"updatedAt"` is the default. `"startedAtMs"` orders
   * by `(start time, id)`, so later metadata writes do not move a request; an
   * adapter that keeps `startedAtMs` only in the record blob orders by the
   * equivalent `created_at` column.
   *
   * `"none"` returns the set in the adapter's own order. Use it for an
   * existence check (`limit: 1` over a status set): sorting would read every
   * matching row, and a session can accumulate many non-terminal ones.
   */
  orderBy?: "startedAtMs" | "updatedAt" | "none";
  /**
   * Populate `record.items` on each returned record. Default false, which
   * saves a query on adapters that store items separately; adapters that
   * store items inline ignore the flag.
   */
  withItems?: boolean;
};

export type UserListOptions = {
  limit?: number;
  offset?: number;
};

export type OrgListOptions = {
  userId?: string;
  limit?: number;
  offset?: number;
};

/**
 * The pre-update version a CAS write expects:
 *
 * - a number: write only if the stored version equals it
 * - `"any"`: write unconditionally
 * - `"absent"`: write only if no record exists at this id; a
 *   `ResourceStateStore` tombstone counts as a record
 *
 * `0` differs by store. Scope stores create records at version `0`, so `0`
 * means "stored at exactly 0". `ResourceStateStore` starts at `1`, so its `0`
 * means "no live row" and, unlike `"absent"`, accepts a tombstone.
 */
export type { ExpectedVersion };

/**
 * Outcome of a CAS-aware `Store.set`. A conflict is returned, not thrown, and
 * carries the current value and version so the caller can re-apply its change.
 */
export type SetResult<TRecord> =
  | { ok: true; version: number; record?: TRecord }
  | {
      ok: false;
      conflict: { currentValue: TRecord | undefined; currentVersion: number };
    };

/**
 * Optional CAS-aware verbs that avoid a full-record write for one scope-state
 * field. `path` is a key sequence relative to the record's `state`. An adapter
 * may implement any subset; the CAS persist callback checks per call and falls
 * back to `set`.
 *
 * Concurrency is as for `set`, except that `expectedVersion: "absent"` throws:
 * these verbs change an existing record, so a conflict could never converge.
 * Adapters must write the caller's `updatedAt` as given, so the caller's cached
 * record matches the stored one.
 */
export interface DeltaStoreOps<TRecord> {
  /** Replace the value at `path` inside `state`. The rest of the record is unchanged. */
  patchField?(
    id: string,
    path: string[],
    value: unknown,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Atomically add `delta` to the number at `path` inside `state`. A missing
   * key or `null` counts as `0`; any other non-number throws and writes nothing.
   */
  incField?(
    id: string,
    path: string[],
    delta: number,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Append `values`, in order, to the array at `path` inside `state`. A missing
   * key counts as an empty array; any other non-array, `null` included, throws.
   */
  pushToArray?(
    id: string,
    path: string[],
    values: unknown[],
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Remove the value at `path` inside `state`, leaving sibling keys intact. A
   * missing key is a no-op, though the version still bumps.
   */
  deleteField?(
    id: string,
    path: string[],
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;
}

export interface SessionStore extends DeltaStoreOps<SessionRecord> {
  get(id: string): Promise<SessionRecord | undefined>;
  /**
   * Write `value` if the stored version matches `expectedVersion` (see
   * {@link ExpectedVersion}). `value.version` is the new version to persist.
   * Records are created at version `0`, so `0` matches a live v0 record; pass
   * `"absent"` to win or lose a create race.
   *
   * `delete` leaves no tombstone, so a recreated id may reuse versions: a
   * version is not a substitute for identity.
   */
  set(
    id: string,
    value: SessionRecord,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<SessionRecord>>;
  delete(id: string): Promise<void>;
  list(options?: SessionListOptions): Promise<SessionRecord[]>;
}

export interface RequestStore extends DeltaStoreOps<RequestRecord> {
  get(id: string): Promise<RequestRecord | undefined>;
  /**
   * See `SessionStore.set` for CAS semantics. Every adapter also holds three
   * rules, which the types cannot enforce:
   *
   * - It ignores {@link RequestRecord.abortRequested}: a full record can neither
   *   set nor clear the stored flag.
   * - A record that leaves `items` off keeps the stored items (see
   *   `withHeldItems`); one that carries them may replace them.
   * - A write that settles the request lands its `items` with the status, in one
   *   transaction. With a non-terminal status an adapter may leave `items` to
   *   {@link RequestStore.persistItems}, since they can be stale.
   */
  set(
    id: string,
    value: RequestRecord,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<RequestRecord>>;
  /**
   * Delete the request and everything stored under its id: the record, items,
   * stream events and runOnce results. Ids are reusable, so anything left would
   * be replayed to the next request's owner.
   *
   * Remove the record last, after every child delete has succeeded, so a
   * failure leaves a retryable delete. Wait out event and item writes already
   * in flight for the id, so none lands afterwards.
   */
  delete(id: string): Promise<void>;
  /**
   * {@link RequestStore.delete}, only while the request's status is one of
   * `allowedStatuses`, checked in the same atomic step. A request that started
   * running since the caller judged it keeps everything stored under its id.
   *
   * Writes in flight for the id are waited out, not dropped: when the predicate
   * fails they belong to a live run.
   */
  deleteIfStatus(
    id: string,
    allowedStatuses: readonly RequestStatus[]
  ): Promise<ConditionalWriteResult>;
  list(options?: RequestListOptions): Promise<RequestRecord[]>;

  /**
   * Queue the current items of an in-progress request for writing. Returns at
   * once; the backend flushes asynchronously, and flushed items are readable
   * through `get` while the request still runs. The write that settles a request
   * carries its own items (see {@link RequestStore.set}).
   *
   * Items are merged into the stored set by `id`, last write winning: existing
   * items keep their position and new ids append, so a continuation can persist
   * only its own items. Compare by content, never by object reference: the
   * runtime mutates an item in place, and a reference diff would drop the
   * later write.
   */
  persistItems(requestId: string, items: RuntimeItem[]): void;

  /** Wait for every pending item write, so none lands after a later write. */
  flushItems(requestId: string): Promise<void>;

  /**
   * Drop what the store keeps in memory to make this request's item writes
   * incremental. Item writes still queued for it land first. The runtime calls
   * it after the last live attempt in this process has written everything,
   * `request.hooks.requestFinished` included. A later write under the id still
   * lands in full. A store that keeps no per-request item state omits it.
   */
  releaseItemTracking?(requestId: string): Promise<void>;

  /**
   * Count a request's persisted items without loading them: what
   * `get(id).items.length` would be, or 0 for an unknown request. Reflects
   * flushed writes only, so call `flushItems` first after persisting.
   */
  countItems(requestId: string): Promise<number>;

  /**
   * Whether cancellation has been requested; `false` for an unknown request.
   *
   * Must be O(1) in item count. It runs on every heartbeat tick of every
   * request, so an adapter whose `get()` loads items must not implement it with
   * `get()`.
   */
  isAbortRequested(requestId: string): Promise<boolean>;

  /**
   * Apply `fields` only while the request's status is one of `allowedStatuses`,
   * checking and writing in one atomic step. A version check cannot replace it:
   * terminal transitions persist `version` unchanged.
   * `fields` may also move the status (a {@link ConditionalStatusTransition});
   * the returned `status` is the one found before the move. An empty
   * `allowedStatuses` and an absent record never match.
   * @param expectedIncarnation - Fences the write to the request the caller
   *   read: pass its `resolveRequestIncarnation(record)`. Adapters compare it
   *   with the stored record resolved the same way, never with the raw
   *   `incarnation` field, in the same atomic step; a record that differs is
   *   reported as absent.
   */
  setFieldsIfStatus(
    id: string,
    fields: ConditionalRequestFields,
    allowedStatuses: readonly RequestStatus[],
    updatedAt: number,
    expectedIncarnation?: string
  ): Promise<ConditionalWriteResult>;

  /** Queue stream events for writing, kept in sequence order for replay. Returns at once. */
  persistEvents(requestId: string, events: RequestStreamEvent[]): void;

  /** Wait for every pending event write. Called before the terminal record write. */
  flushEvents(requestId: string): Promise<void>;

  /**
   * Persisted stream events, sorted by `sequence_number`. With `fromSequence`,
   * only events after it; without it, the full log.
   */
  getEvents(requestId: string, fromSequence?: number): Promise<RequestStreamEvent[]>;

  /**
   * Yield a request's events as they are persisted: first a catch-up of events
   * after `options.fromSequence`, then live ones, until `options.signal` aborts,
   * the request reaches a terminal status or the liveness timeout passes.
   * Backends without a cross-process push primitive poll.
   */
  subscribeToEvents(
    requestId: string,
    options: SubscribeToEventsOptions
  ): AsyncIterableIterator<RequestStreamEvent>;

  /**
   * The memoized result of a `ctx.runOnce(key, fn)` call, or `{ found: false }`.
   * The stored value is opaque JSON.
   */
  getRunOnceResult(
    requestId: string,
    key: string
  ): Promise<{ found: boolean; value?: unknown }>;

  /**
   * Persist the result of a `ctx.runOnce(key, fn)` call, replacing any prior
   * value. Callers serialize execution per key.
   */
  setRunOnceResult(
    requestId: string,
    key: string,
    value: unknown
  ): Promise<void>;
}

/**
 * Options for `RequestStore.subscribeToEvents`. `fromSequence` is required so a
 * reconnecting client cannot re-receive the whole log by leaving it out.
 */
export interface SubscribeToEventsOptions {
  /** Subscriber's last-seen sequence number; `0` means no events seen. */
  fromSequence: number;
  /** Aborts the subscription cleanly when the SSE client disconnects. */
  signal?: AbortSignal;
  /**
   * How long without an event or a terminal status before the iterator yields
   * a synthetic, unpersisted `request.interrupted` event and closes. Default
   * `30000`. The in-memory store ignores it.
   */
  livenessTimeoutMs?: number;
  /**
   * Bounded queue capacity for this subscription. On overflow the iterator
   * throws `StoreSubscriptionError("backpressure_overflow")`. Default `1000`.
   */
  maxPendingEvents?: number;
  /**
   * Treat `request.suspended` as a checkpoint, not a stream terminal: yield it
   * and keep following until `completed`, `failed`, `incomplete` or `aborted`.
   * The attach route sets it only while a continuation lease is held, and
   * closes the wire if the continuation suspends again with the lease gone.
   * Default `false`.
   */
  followThroughSuspend?: boolean;
  /**
   * Fence against the request id being deleted and reused mid-stream. An
   * adapter calls it after every read that returned events, before yielding
   * any; when it resolves `false` or throws, the iterator yields none of that
   * batch and ends. Absent means no fence.
   */
  isStillAuthorized?: () => Promise<boolean>;
}

export interface UserStore extends DeltaStoreOps<UserRecord> {
  get(id: string): Promise<UserRecord | undefined>;
  /** See `SessionStore.set` for CAS semantics. */
  set(
    id: string,
    value: UserRecord,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<UserRecord>>;
  delete(id: string): Promise<void>;
  list(options?: UserListOptions): Promise<UserRecord[]>;
}

export interface OrgStore extends DeltaStoreOps<OrgRecord> {
  get(id: string): Promise<OrgRecord | undefined>;
  /** See `SessionStore.set` for CAS semantics. */
  set(
    id: string,
    value: OrgRecord,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<OrgRecord>>;
  delete(id: string): Promise<void>;
  list(options?: OrgListOptions): Promise<OrgRecord[]>;
}

export type ActiveRequestEntry = {
  requestId: string;
  flowKind: string;
  /** The owning flow instance's id. See {@link SessionRecord.flowId}. */
  flowId?: string;
  actionName: string;
  sessionId?: string;
  userId: string;
  orgId?: string;
  /** Bare tenant id, so recovery re-dispatches within the same tenant. Undefined for single-tenant requests. */
  tenantId?: string;
  /** Inbound transport provenance — see `RequestRecord.source`. */
  source: string;
  input?: unknown;
  metadata?: Record<string, unknown>;
  startedAt: number;
  lastHeartbeatAt: number;
  /**
   * When the entry was queued for an external runner that has not claimed it.
   * While set, `lastHeartbeatAt` measures how long the job has waited, so its
   * age does not mean a dead worker. Absent means claimed or in-process:
   * `runAction` re-registers the entry without it. Guard with `!= null`; `0` is
   * a valid instant.
   */
  queuedAt?: number;
};

export interface ActiveRequestRegistry {
  /**
   * Whether entries written by one process are visible to every other process
   * in the deployment. Read it with {@link isRegistrySharedAcrossProcesses}:
   * absent means not shared, and treating it as shared would make another
   * process's healthy request look dead. An adapter that cannot tell from its
   * own construction (a file that may or may not be on a shared volume)
   * declares `false`.
   */
  readonly sharedAcrossProcesses?: boolean;

  /** Register a new in-flight request. Called at the start of runAction. */
  register(entry: ActiveRequestEntry): Promise<void>;

  /** Update the heartbeat timestamp. Called on a periodic interval. */
  heartbeat(requestId: string): Promise<void>;

  /** Remove a request from the registry. Called on terminal (success/failure). */
  deregister(requestId: string): Promise<void>;

  /** Return all entries whose lastHeartbeatAt is older than Date.now() - thresholdMs. */
  listStale(thresholdMs: number): Promise<ActiveRequestEntry[]>;

  /** Return all currently registered entries. */
  listAll(): Promise<ActiveRequestEntry[]>;

  /** Return a single entry by requestId, or undefined. */
  get(requestId: string): Promise<ActiveRequestEntry | undefined>;
}

/**
 * Scope discriminator for content storage.
 * Excludes "request" since request-scoped resources are not supported.
 */
export type ContentScopeType = "session" | "user" | "org";

/**
 * The scope kind a resource row is stored under. Differs from the declared
 * {@link ContentScopeType} in one case: a session-scoped resource marked
 * `sharedToLineage` stores under `lineage`. That space is kept apart from
 * `session` because session ids are caller-chosen, so a caller could otherwise
 * occupy a lineage's bucket by picking its id. Adapters treat this as an
 * opaque string.
 */
export type StorageScopeType = ContentScopeType | "lineage";

/**
 * Resource content persistence, kept apart from scope records so an adapter
 * can store the two in different places. Content is addressed by
 * `(scopeType, scopeId, resourceKey)`.
 */
export interface ContentStore {
  /** Read a single resource's content. */
  get(scopeType: StorageScopeType, scopeId: string, resourceKey: string): Promise<string | undefined>;

  /** Write a single resource's content. Creates or overwrites. */
  set(scopeType: StorageScopeType, scopeId: string, resourceKey: string, content: string): Promise<void>;

  /** Delete a single resource's content. */
  delete(scopeType: StorageScopeType, scopeId: string, resourceKey: string): Promise<void>;

  /** Read all content for a scope instance. Used during state route reads (full-scope view). */
  getAll(scopeType: StorageScopeType, scopeId: string): Promise<Record<string, string>>;

  /**
   * Read every content entry in a scope whose resourceKey starts with
   * `keyPrefix`. The match is on the key string, whole path segments
   * (`notes/shared/`) or part of a name (`notes/sh`); `/` is not special. An
   * empty `keyPrefix` is equivalent to `getAll`.
   */
  getByPrefix(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, string>>;

  /** Delete all content for a scope instance. Used during scope record deletion. */
  deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void>;

  /**
   * The keys `getByPrefix` would answer, each with its content's size in
   * bytes, without reading the content. Absent on a store that can't: the
   * engine then measures what `getByPrefix` reads (`stores/stored-sizes.ts`).
   */
  sizes?(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, number>>;
}

/** Phantom brand for {@link VersionedResourceState}. Type-level only. */
declare const versionedResourceStateBrand: unique symbol;

/**
 * A live resource state row with the CAS version it was read at. Pass the
 * version back as `set`'s `expectedVersion` and the write lands only if nobody
 * changed the key in between.
 *
 * Branded so that it, and any `Record` of it, is not assignable to
 * `JsonObject`: passing one where bare state is expected is a type error. Use
 * {@link toBareState} or {@link toBareStates} to unwrap. Constructing one stays
 * a plain object literal.
 */
export type VersionedResourceState = {
  /**
   * Never present at runtime. The key is a string because a `JsonObject`'s
   * index signature only constrains string keys.
   */
  readonly __versionedResourceState?: typeof versionedResourceStateBrand;
  /** The stored state. A tombstone is never returned, so this is always live. */
  state: JsonObject;
  /** Monotonic per key, never reused — see {@link ResourceStateStore}. */
  version: number;
};

/**
 * One declared index's values for one row, as a `set` carries them. The engine
 * computes them from the app's declared indexes; a store only keeps them in
 * step with the row. See {@link ResourceStateIndexes}.
 */
export type ResourceIndexEntry = {
  /** The collection's full declared pattern (not its storage prefix). Opaque to the store, except that it decides which keys the index covers. */
  collection: string;
  /** The index's stored name, its version included. Opaque to the store. */
  index: string;
  /** The row's canonical value strings for this index. Empty: the row has no value for it. */
  values: string[];
};

/** The optional last argument of {@link ResourceStateStore.set}. */
export type ResourceStateSetOptions = {
  /**
   * The row's entries for each index the writer declares. A store with
   * {@link ResourceStateStore.indexes} commits them with the row, or not at
   * all. A store without index verbs ignores them.
   */
  indexEntries?: ResourceIndexEntry[];
};

/**
 * Whether a scope's index can answer a lookup. `unbuilt`: no build has
 * finished, or a write cleared it. `building`: a build has begun and nothing
 * has cleared it since. `built`: the index holds an entry for every live row
 * the collection covers.
 */
export type ResourceIndexBuildStatus = "unbuilt" | "building" | "built";

/** One row's entries, as a build found them. */
export type ResourceIndexBuildEntry = {
  /** The row's resource key. */
  key: string;
  /** The row's canonical value strings for the index being built. */
  values: string[];
};

/**
 * The index verbs a store may implement, all four or none; without them the
 * engine answers a lookup by scanning the scope's rows.
 *
 * Once built, an index covers at least every live row of its collection. The
 * engine re-checks each hit, so a stale entry is harmless; a missing one is not.
 * - A successful `set` replaces the key's entries in the row's own commit, and
 *   clears the build marker of every index in the scope whose collection
 *   matches the key but which the call does not list. A conflict changes nothing.
 * - `delete`, `deleteAll` and `purgeTombstones` remove entries, not markers.
 * - A build only adds entries: a live write may land while it scans.
 */
export interface ResourceStateIndexes {
  /** Whether `index` of `collection` is built in this scope. `unbuilt` when nothing was recorded. */
  state(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string
  ): Promise<ResourceIndexBuildStatus>;

  /**
   * Record that a build of `index` has begun in this scope. Returns the token
   * `completeBuild` must pass back; a later `beginBuild` replaces it.
   */
  beginBuild(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string
  ): Promise<string>;

  /**
   * Add `entries` and mark the index `built`, in one commit, only if the marker
   * for `build` is still there. Returns whether it did; otherwise nothing is
   * written and the next lookup builds again.
   */
  completeBuild(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string,
    build: string,
    entries: ResourceIndexBuildEntry[]
  ): Promise<boolean>;

  /**
   * The keys with an entry of `value` for `index`, ascending. With `page`: at
   * most `page.limit` keys strictly past `page.after` in `page.order`.
   */
  findKeys(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string,
    value: string,
    page?: ResourceIndexPage
  ): Promise<string[]>;
}

/** One page of an index lookup ({@link ResourceStateIndexes.findKeys}): keys in byte order. */
export type ResourceIndexPage = {
  /** The most keys to answer. */
  limit: number;
  /** The last key of the previous page: this page starts past it, in `order`. */
  after?: string;
  /** Ascending or descending key order. */
  order: "asc" | "desc";
};

/**
 * Resource state persistence, addressed by `(scopeType, scopeId, resourceKey)`
 * like {@link ContentStore}. Unlike content, state is read-modify-written by
 * concurrent workers, so every write is compare-and-swap.
 * - A row is live, or a tombstone: unreadable, payload dropped, version kept.
 * - The first create writes version `1` and each write adds 1. A recreate
 *   continues from the tombstone's version, so an old version never matches.
 *   Only {@link purgeTombstones} ends that; no sweep or TTL may. A row written
 *   before versioning reads as live at version `1`.
 * - Every state crossing the boundary is a deep copy, both ways.
 * - The filesystem adapter does not guard two processes over one directory.
 */
export interface ResourceStateStore {
  /** A resource's live state and version, or `undefined` when absent or tombstoned. */
  get(
    scopeType: StorageScopeType,
    scopeId: string,
    resourceKey: string
  ): Promise<VersionedResourceState | undefined>;

  /**
   * Write a resource's state if `expectedVersion` still holds: a positive integer
   * equals the live version, `0` means no live row, `"absent"` means no row, not
   * even a tombstone, `"any"` always writes. Any other number (negative,
   * fractional, `NaN`, `Infinity`) throws. Implementations copy `state` before
   * their first `await`, so a later caller mutation is never what commits.
   *
   * On conflict `currentValue` is `undefined` when the row is tombstoned: treat
   * that as deleted and stop. Retry through the resource CAS driver, not
   * `runWithCAS`, so a conflict never resurrects or overwrites a row.
   */
  set(
    scopeType: StorageScopeType,
    scopeId: string,
    resourceKey: string,
    state: JsonObject,
    expectedVersion: ExpectedVersion,
    options?: ResourceStateSetOptions
  ): Promise<SetResult<JsonObject>>;

  /**
   * Tombstone a resource's state if `expectedVersion` still holds. Deleting an
   * absent or tombstoned key succeeds; an absent key reports `version: 0`, which
   * is never a basis for a later write. Throws a `TypeError` on `"absent"`: use
   * `0` for "no live row". Any other number that `set` refuses throws here too.
   *
   * If a live row appears after the delete found none, `"any"` still succeeds
   * with `version: 0`, never the new row's version, and a positive version
   * conflicts with the version now stored.
   */
  delete(
    scopeType: StorageScopeType,
    scopeId: string,
    resourceKey: string,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<JsonObject>>;

  /** Read all live state for a scope instance, each entry with its version. */
  getAll(
    scopeType: StorageScopeType,
    scopeId: string
  ): Promise<Record<string, VersionedResourceState>>;

  /**
   * Read every live entry in a scope whose resourceKey starts with `keyPrefix`,
   * each with its version. Prefixes match as in {@link ContentStore.getByPrefix}.
   */
  getByPrefix(
    scopeType: StorageScopeType,
    scopeId: string,
    keyPrefix: string
  ): Promise<Record<string, VersionedResourceState>>;

  /**
   * Tombstone all live state for a scope instance, retaining each key's
   * version. Used when a scope record is deleted. It only touches existing rows,
   * so a create of a never-written key can still land afterwards.
   */
  deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void>;

  /**
   * Remove a scope's tombstoned rows outright, so those keys read as never
   * written. Live rows are untouched. Called when a scope is re-created under a
   * reused id, not on teardown: otherwise the old tombstones refuse every
   * `"absent"` write and the new scope's static resources are unwritable.
   *
   * Purge first, create the scope second: a purge that fails after the create
   * leaves a live scope over tombstones with nothing to retry it. Known limits:
   * purged keys restart at version `1`, so a straggler from the old scope can
   * match a new row, and a caller that purges and then loses the create race
   * lets a deleted key be recreated in the winner's scope.
   */
  purgeTombstones(scopeType: StorageScopeType, scopeId: string): Promise<void>;

  /**
   * The live keys `getByPrefix` would answer, each with its state's stored size
   * in bytes, without reading any state. Absent on a store that can't.
   */
  sizes?(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, number>>;

  /** The index verbs. Absent on a store that keeps no entries (filesystem): the engine scans instead. */
  indexes?: ResourceStateIndexes;

  /**
   * One collection's live rows across every session one owner has, a page at a
   * time. Absent on a store built without the session store it joins to: the
   * engine then refuses the read.
   */
  listAcrossSessions?(query: AcrossSessionsQuery): Promise<AcrossSessionsStoredRow[]>;
}

/**
 * The owner a read across sessions is scoped to: the same user, tenant and
 * organization, each exact, absent matching only absent.
 */
export type AcrossSessionsOwner = {
  userId: string;
  tenantId: string | undefined;
  orgId: string | undefined;
};

/**
 * One page of {@link ResourceStateStore.listAcrossSessions}: the live
 * session-scoped rows under `keyPrefix` in every session `owner` holds (any
 * parentage), ordered by session storage key, then row key, both in byte
 * order. Rows strictly after `after`, at most `limit`.
 *
 * Rows are a superset: the engine checks each against the collection's pattern,
 * the owner's per-row admission and any declared index after the read.
 */
export type AcrossSessionsQuery = {
  owner: AcrossSessionsOwner;
  /** The collection's storage prefix: `""` or ending in `/`. */
  keyPrefix: string;
  /** Only the rows of the session with this storage key (`resolveSessionStorageKey`), still joined on the owner. */
  session?: string;
  /** Only the row at this exact key in each session. */
  key?: string;
  /**
   * Only rows with an entry of `value` for the stored index `index` of
   * `collection`, plus every row of a session whose index is not built there
   * (a store without index verbs ignores it and answers every row).
   */
  index?: { collection: string; index: string; value: string };
  /** The last row of the previous page, by session storage key and row key. */
  after?: { sessionKey: string; key: string };
  limit: number;
};

/** One row {@link ResourceStateStore.listAcrossSessions} answers. */
export type AcrossSessionsStoredRow = {
  /** The session's storage key (`resolveSessionStorageKey`). */
  sessionKey: string;
  /** The session's owner and flow, read in the same statement, for the engine's per-row admission. */
  session: Pick<SessionRecord, "flowKind" | "flowId" | "userId" | "orgId" | "tenantId">;
  key: string;
  state: JsonObject;
  version: number;
};

/**
 * Durable sequencer checkpoints, latest only: each write replaces the record at
 * `(requestId, blockInstanceId)`. A sequencer's terminal state_snapshot deletes
 * its own.
 */
export interface CheckpointStore {
  /** `false` when this store keeps nothing past the process. Absent means it persists. */
  readonly persists?: boolean;

  /** Overwrite the latest checkpoint for this sequencer instance. */
  write(checkpoint: SequencerCheckpoint): Promise<void>;

  /** Read the latest checkpoint, or `null` if none exists. */
  latest(requestId: string, blockInstanceId: string): Promise<SequencerCheckpoint | null>;

  /** Remove the checkpoint when its sequencer reaches terminal state. */
  delete(requestId: string, blockInstanceId: string): Promise<void>;

  /**
   * Remove every checkpoint for `requestId` across all blockInstanceIds.
   * Idempotent — a request with no checkpoints is a no-op, never an error.
   */
  deleteForRequest(requestId: string): Promise<void>;
}

/** A trace event captured by the runtime. `sequenceNumber` increases per request, for cursor reads. */
export type TraceEvent = {
  requestId: string;
  sequenceNumber: number;
  ts: number;
  type: "trace.item.added" | "trace.item.done";
  item: BlockTraceItem | RouterDecisionItem | StateSnapshotItem;
};

/**
 * Per-request, append-only trace event log. Implementations bound retention, so
 * callers must not assume unbounded history. `flush` makes batched writes
 * durable before a read; `getEvents` takes `fromSequence` as an exclusive lower
 * bound; `listRequestIds` returns retained ids in insertion order.
 *
 * TODO: cross-process live tail.
 */
export interface TraceStore {
  appendEvent(requestId: string, event: TraceEvent): Promise<void>;
  flush(requestId: string): Promise<void>;
  getEvents(requestId: string, fromSequence?: number): Promise<TraceEvent[]>;
  listRequestIds(): Promise<string[]>;
}

/** Persistence for the suspensions `ctx.suspend()` creates, resolved later through the resume endpoint. */
export interface SuspensionStore {
  /** `false` when this store keeps nothing past the process. Absent means it persists. */
  readonly persists?: boolean;

  /** Create or update a suspension record. */
  set(record: SuspensionRecord): Promise<void>;

  /** Get a suspension by (requestId, suspensionId). */
  get(
    requestId: string,
    suspensionId: string
  ): Promise<SuspensionRecord | null>;

  /** List suspensions matching a filter. */
  list(filter?: SuspensionFilter): Promise<SuspensionRecord[]>;

  /** Delete all suspensions for a request. */
  deleteForRequest(requestId: string): Promise<void>;

  /**
   * Delete up to `limit` suspensions in a terminal status (approved, rejected,
   * timed_out, expired) whose `resolvedAt` is before `cutoffMs`. Returns the
   * number deleted, so a sweeper loops until `deleted < limit`.
   */
  pruneTerminalBefore(cutoffMs: number, limit: number): Promise<number>;

  /**
   * One user's pending, unexpired suspensions that wait on them (a reason in
   * `USER_SUSPENSION_REASONS`), in one query joined to the request. Both the
   * request's and the suspension's user must match, and tenant and org match
   * exactly and NULL-safely. A suspension whose request is missing is left out.
   *
   * Oldest first by `(createdAt, requestId, suspensionId)`, strictly after
   * `query.after`. Build each row with `projectUserSuspension`, never from a
   * spread record.
   */
  listPendingForUser(query: PendingUserSuspensionQuery): Promise<PendingUserSuspension[]>;
}

/** Leases that prevent concurrent resume: at most one unexpired lease per request. */
export interface LeaseStore {
  /** Acquire a lease, or return null while another holder's is unexpired. */
  acquire(
    requestId: string,
    options: LeaseOptions
  ): Promise<Lease | null>;

  /** Release a lease by (requestId, leaseId). */
  release(requestId: string, leaseId: string): Promise<void>;

  /** Get the current lease for a request, if any. */
  get(requestId: string): Promise<Lease | null>;

  /** Remove expired leases. Called periodically or on acquire. */
  pruneExpired(): Promise<void>;
}

/**
 * Where a wake is kept: one per session, internal entry and resolver identity.
 * `tenantId` and `resolvedBy` are part of the key, so neither two tenants'
 * sessions under one id nor writers under two resolvers share a wake.
 */
export type WakeKey = {
  readonly tenantId?: string;
  /** The session the wake runs its entry in (the session id, not its storage key). */
  readonly sessionId: string;
  /** The internal entry the wake dispatches in that session. */
  readonly entry: string;
  /**
   * The resolver identity behind the writer's principal (`Principal.resolvedBy`).
   * The woken run carries it, so it reaches the own-resolver sessions that
   * resolver admits. Absent is its own key value: that run admits none.
   */
  readonly resolvedBy?: string;
};

/** What a writer owes a wake: the key, its owner and its due time, all server-written. */
export type WakeInput = WakeKey & {
  /** The flow instance the session belongs to: its exact `id`. */
  readonly flowKind: string;
  /** The session's owner, as the wake's dispatch runs as. */
  readonly userId: string;
  readonly orgId: string;
  /**
   * The outside delivery that started the writer's run, which the woken run
   * carries. A wake keeps the first origin written until it is cleared: an
   * origin only restricts, so no write may drop it.
   */
  readonly origin?: DeliveryOrigin;
  /** When the debt is due (epoch ms). */
  readonly dueAt: number;
  /**
   * When the write the wake guards must have landed by (epoch ms): the writer's
   * request lease. A pass that finds nothing owed before then moves the wake
   * here instead of clearing it.
   */
  readonly landBy: number;
};

/**
 * A debt's due time, fired by the durability sweeper until a pass in its
 * session clears it. Written before the write that owes, so a crash between the
 * two leaves a wake that pays nothing, never a debt with no wake.
 */
export type WakeRecord = WakeInput & {
  /** Bumped by every {@link WakeStore.owe}, so a pass clears only what it read. */
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
};

/**
 * Wake persistence. Optional on the store registry: a host without it pays
 * debts on its fast paths only.
 *
 * {@link owe} keeps one wake per key, coalescing to the earlier due time, the
 * later `landBy` and the first `origin`, and bumps the version. {@link move} and
 * {@link clear} apply only at the version a pass read, so a wake written during
 * the pass survives it. Neither bumps the version.
 */
export interface WakeStore {
  /** Write the wake, or coalesce into the one already kept under its key. */
  owe(input: WakeInput): Promise<WakeRecord>;
  /** The wake kept under `key`, or `null`. */
  get(key: WakeKey): Promise<WakeRecord | null>;
  /** Move the wake to `dueAt`, if it is still at `version`. `true` when moved. */
  move(key: WakeKey, version: number, dueAt: number): Promise<boolean>;
  /** Delete the wake, if it is still at `version`. `true` when cleared. */
  clear(key: WakeKey, version: number): Promise<boolean>;
  /** Wakes due at or before `now`, earliest first, at most `limit`. */
  listDue(now: number, limit: number): Promise<WakeRecord[]>;
  /** The earliest due time of any wake, or `null` when none is kept. */
  earliestDueAt(): Promise<number | null>;
}

export type StoreRegistry = {
  session: SessionStore;
  request: RequestStore;
  user: UserStore;
  org: OrgStore;
  activeRequests: ActiveRequestRegistry;
  content: ContentStore;
  resourceState: ResourceStateStore;
  checkpoints: CheckpointStore;
  traces: TraceStore;
  suspensions: SuspensionStore;
  leases: LeaseStore;
  /** Debts' due times. Optional: without it a host keeps the fast paths only. */
  wakes?: WakeStore;
  /**
   * The change bus: request and session writes publish a notice on their
   * session's topic, which a client following the session reads on. Optional on
   * a registry you build yourself: every entry that takes one fills an
   * in-memory bus when it has none (`withChangeBus`).
   */
  bus?: ChangeBus;
  /**
   * Where attachment bytes live. `createFlowState` always fills it: on disk when
   * the sessions persist, in memory when they don't. Optional on a registry you
   * build yourself; without it the upload and read routes answer
   * `attachments_not_configured`.
   */
  blobs?: BlobStore;
  /**
   * How much space this registry's storage takes, measured now. Left out by a
   * store that keeps nothing on disk or cannot measure. Served by the debug
   * route `GET /api/flows/debug/storage`.
   */
  storageSize?: () => Promise<StorageSize>;
};

/**
 * One reading of a store's size. `kind` names the backend (`"sqlite"`,
 * `"filesystem"`, `"postgres"` or an adapter's own name). `location` says what
 * was measured, for a person to read (a path or database name), never a
 * credential.
 */
export type StorageSize = {
  kind: string;
  /** Bytes the store's files or tables take. */
  bytes: number;
  location?: string;
};

/**
 * Passed to `onPersistError` when an adapter's background write fails. `store`
 * names the store ("request", "traces", "activeRequests") and `id` the affected
 * record key.
 */
export type PersistErrorInfo = {
  store: string;
  id: string;
  error: Error;
};

/**
 * Hook fired when a store's background write fails, configured on the store
 * factory (`createFilesystemStores({ onPersistError })`). Adapters log the
 * failure whether or not it is set.
 */
export type PersistErrorHandler = (info: PersistErrorInfo) => void;

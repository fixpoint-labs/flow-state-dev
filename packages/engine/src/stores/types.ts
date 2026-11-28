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
import type { ChangeBus } from "../bus/types";
import type { BlobStore } from "../blobs/types";
import type { PrincipalKind } from "../context/principal";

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
   * The flow instance this record belongs to — the exact `id` of the instance
   * it was created under. Every new framework write stamps it; a record
   * persisted before the field existed reads back `undefined` (or `null` from
   * a store that nulls absent keys). Readers resolve it through
   * `context/record-owner.ts`, which is also where a legacy row's compatibility
   * rule lives: only known singleton history is attributed without a migration.
   *
   * Distinct from {@link SessionRecord.flowKind}, which stays the definition's
   * kind — descriptive metadata and a grouping filter, never an address that
   * decides routing, authorization or which instance's declarations apply.
   */
  flowId?: string;
  userId: string;
  orgId?: string;
  // FIX-682.
  /**
   * Bare tenant id this session belongs to. The session record's
   * `id` is already tenant-namespaced (`${tenantId}:${sessionId}`); this field
   * keeps the bare tenant for cross-reference and `SessionListOptions.tenantId`
   * filtering. Undefined for single-tenant sessions.
   */
  tenantId?: string;
  // FIX-1009; BP-030.
  /**
   * Bare id of the session this session belongs to. Undefined for a
   * top-level session — one a person started — which is every session that
   * exists today. A record persisted before this field existed reads back as
   * `undefined`, and a store that nulls absent keys hands back `null`; both
   * mean top-level, so readers must guard with `== null`.
   *
   * Bare, not tenant-namespaced, matching {@link RequestRecord.sessionId}:
   * isolation comes from conjoining `tenantId` in the list filter, not from
   * namespacing this field.
   */
  parentSessionId?: string;
  // FIX-1068; BP-030.
  /**
   * The lineage this session belongs to — the address every resource
   * it declares `sharedToLineage` stores under.
   *
   * **Minted, not derived.** A root session mints one when its record is
   * created; every descendant inherits that same literal value at spawn. The
   * address is therefore a value that is written once and read back, rather than
   * something reconstructed at each read out of session identity — which is
   * mutable, reusable, concurrently creatable, and has a legacy shape.
   *
   * That is what makes the hard cases go away instead of needing handling. A
   * deleted session id recreated by anyone gets a NEW record and therefore a new
   * lineage, so a surviving descendant of the old lineage keeps its own address
   * with no owner or incarnation conjoined into it.
   *
   * Absent on records written before this field existed. Those are read as their
   * own lineage keyed by their session storage key — safe because a
   * *recreated* session always gets a record that carries the field, so two
   * records can never both fall back to one id.
   */
  lineageId?: string;
  // FIX-2942; BP-030; BP-031.
  /**
   * The kind of the principal that created this session (`context/principal.ts`):
   * a person's, or a machine's (a schedule's gateway, the system user, a
   * delivery). A run in a machine's session reaches no session but its own.
   * Written once, by the birth (`birthSession`), from the creating run's
   * principal, never from a caller's input. `set` keeps the stored value
   * whatever a later write carries, so a stale whole-record write can't
   * change it.
   *
   * `== null` on a record written before the field existed: classified from
   * its first request record instead (`context/session-kind.ts`).
   */
  principalKind?: PrincipalKind;
  /**
   * A random token minted once per birth (`birthSession`): what tells two
   * incarnations of one session id apart when their birth time (millisecond
   * resolution) and lineage (inherited or derived) match. `set` keeps the
   * stored value whatever a later write carries, as for {@link principalKind}.
   *
   * `== null` on a record written before the field: compared by its birth
   * time and lineage instead (`sameSessionIncarnation`).
   */
  incarnationToken?: string;
  /**
   * The incarnation of the session that dispatched this one
   * (`sessionIncarnation`), recorded by the dispatch seam at the child's birth.
   * Binds the child to that parent record, not to its reusable bare id.
   * `== null` on a top-level session and on a child born before the field.
   */
  parentIncarnation?: string;
  // FIX-1010; BP-030.
  /**
   * Human-readable name for the body of work a child session was
   * dispatched for. Stamped by the dispatch seam
   * (`context/create-request-host.ts`) from the key the child was
   * derived from — **never** from {@link SessionRecord.metadata}, which is the
   * caller's own free-form bag and can say anything.
   *
   * **This field carries no authority, and neither does
   * {@link SessionRecord.coordinate}.** `evaluateAdoption` together with the
   * `key-occupied` refusal (`context/dispatch-run.ts`) is the *sole*
   * discriminator for "is this session ours" — routing, authorization,
   * adoption and identity are decided there and nowhere else. Nothing may read
   * these two fields to make any of those decisions; they exist to put a
   * readable name on a row in a UI instead of an opaque derived id.
   *
   * That restriction is exactly what makes keeping them safe. A *second*
   * discriminator could disagree with `evaluateAdoption` and hand a session to
   * the wrong owner; a display-only field has nothing to disagree with. Adding
   * a read of these fields to any decision path reintroduces that hazard and
   * is the change this note exists to stop.
   *
   * Optional and additive. A child written before this field existed
   * reads back `undefined`, a store that nulls absent keys hands back `null`,
   * and an adopted legacy child is never backfilled — all three mean
   * *unlabelled*, which is a row a UI shows without a name, not an error. Guard
   * with `== null`.
   */
  topic?: string;
  /**
   * Which entry a child was dispatched for, as `<type>:<target>`, absent on a
   * session nothing dispatched. Same writer, same server-derived source, and the same
   * no-authority rule: see {@link SessionRecord.topic}, which carries the whole
   * contract for both fields.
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
  // FIX-682.
  /**
   * Bare tenant id this request ran under. `sessionId` stays bare;
   * isolation of cross-turn history comes from filtering `request.list` by
   * the session's request scope (`sessionRequestScope`: `sessionId`,
   * `tenantId`, owner, organization and flow) rather than from namespacing the
   * `sessionId` field — which keeps request recovery a clean pass-through. Undefined for
   * single-tenant requests.
   */
  tenantId?: string;
  /**
   * The kind of the principal this request runs as, as its door set it
   * (`context/principal.ts`). A run started from this record (a continuation,
   * a queued job, a recovery) reads it, never a payload. `== null` on a
   * record written before the field.
   */
  principalKind?: PrincipalKind;
  /**
   * The resolver identity that produced the request's principal
   * (`Principal.resolvedBy`). `== null` → none: a run from this record
   * reaches no target whose flow has a resolver of its own.
   */
  resolvedBy?: string;
  // BP-030.
  /**
   * Which request this record is, among every request that has held its id.
   *
   * **Minted, not derived**, like {@link SessionRecord.lineageId}: a random
   * token stamped once, when the record is first created
   * (`createInitialRequestRecord`), and carried unchanged by every later write.
   * The same-owner hand-off in `claimRequestRecord` keeps the stored value
   * rather than writing its own. A request id is the caller's to choose and
   * can be reused once retention deletes its record; the record created in its
   * place gets a new token, so anything keyed on it (a run workspace) does not
   * carry over. `createdAt` cannot do this job: two records can share a
   * millisecond.
   *
   * Absent on records written before this field existed. Read it through
   * `resolveRequestIncarnation` (`stores/scope-keys.ts`), which derives a
   * stable value for those from `createdAt`, under a prefix no minted token
   * uses. Surfaced to blocks as `ctx.request.incarnation`.
   */
  incarnation?: string;
  // FIX-438.
  /**
   * Provenance of the inbound transport that produced this request.
   * Set from `InboundRequestEnvelope.source`. Open string —
   * documented known-set: `http` | `mcp` | `webhook` | `scheduled` |
   * `notification`. Reads of records persisted before this field existed
   * default to `"http"` in the store implementations.
   */
  source: string;
  status: RequestStatus;
  startedAtMs: number;
  // FIX-1613; BP-030.
  /**
   * Where the turns this request read begin: the first past turn
   * its history window held, when earlier turns had fallen out of it. A
   * screen draws its divider before that request and says the turns above it
   * are out of view. Absent when every earlier turn was in the window, and on
   * records written before this field existed (guard with `== null`).
   */
  historyStart?: { requestId: string };
  completedAtMs?: number;
  // BP-030.
  /**
   * When the request's run finished writing under this id: set as the run's
   * last write, after `onFinished`, which follows the terminal status.
   *
   * - `null`: written by a version that stamps it, and the run has not
   *   finished (it is still running, or died before stamping; the
   *   stale-request sweep stamps a dead one).
   * - absent: written before this field existed, so whether the run
   *   finished is unknown. Tell the two apart with `=== null`, never truthiness.
   *
   * Session retention deletes a request only once this is set, so a run's
   * late writes cannot land under an id that has been freed and reused.
   */
  finalizedAtMs?: number | null;
  /**
   * Whether the run keeps heartbeating from its terminal write until it
   * stamps `finalizedAtMs`. Only then does a stale active-request entry mean
   * the run died in its tail, so only then may the stale-request sweep stamp
   * the record for it. `false` when heartbeats are off
   * (`request.heartbeatIntervalMs: 0`) or on a failure path, which stops
   * beating before `onFinished`; such a record is stamped only by its own run.
   * Absent on records from before the field: never stamped by the sweep.
   */
  heartbeatsUntilFinalized?: boolean;
  failedAtMs?: number;
  metadata?: Record<string, unknown>;
  input?: unknown;
  // BP-030.
  /**
   * The files the person's message carried, in reference form, as the parse
   * step checked them. What `ctx.request.attachments` reads, so a resumed or
   * queued run sees the same files. `== null` → none: records written before
   * the field have none.
   */
  attachments?: FileContent[];
  /**
   * The request's item log, trace rows included. Adapters that store items
   * separately may leave this `undefined` on `list()` results unless
   * `RequestListOptions.withItems` is true.
   */
  items?: RuntimeItem[];
  interruptedAt?: number;
  // FIX-1026.
  /**
   * Whether cancellation has been requested for this request.
   *
   * **Readable here, but NOT writable through {@link RequestStore.set}.** A
   * full record handed to `set` cannot change the stored value in either
   * direction — it can neither set the flag nor clear one. The only write path
   * is {@link RequestStore.setFieldsIfStatus}; the only cheap read path is
   * {@link RequestStore.isAbortRequested}.
   *
   * The field is carried as a passenger by every full-record writer (they all
   * build `{ ...heldRecord, ...patch }` from a snapshot taken before the flag
   * existed, the longest-lived being the execution context's run-lifetime
   * `requestRef`). Taking it off `set`'s write surface is what makes those
   * writers harmless without changing a single call site.
   *
   * `boolean | undefined` — read it with `=== true`, never truthily.
   */
  abortRequested?: boolean;
  abortedAt?: number;
  // FIX-1661; BP-030.
  /**
   * What the action came to, written in the same record write as the final
   * status. Built only by `buildRequestActionResult`
   * (`execution/request-action-result.ts`), so every writer of a final status
   * fills it the same way.
   *
   * Read absence by status (guard with `== null`):
   *
   * - `completed`, `incomplete` or `failed` with no `result` — no result was
   *   recorded: a record written before this field existed.
   * - `aborted` or `interrupted` — never carries one; the status says it.
   * - `in_progress` or `suspended` — not finished yet.
   *
   * The engine stores the value; it never interprets it (a refusal convention
   * such as `{ ok: false }` belongs to whoever reads it).
   */
  result?: RequestActionResult;
  // FIX-2145.
  /**
   * What the request's model calls spent before it last suspended, by model.
   * Written by the engine when the request suspends, or when its
   * client went away and that run's ending has handed the spend on; a resume or
   * continuation starts its spend ledger from it, so
   * `ctx.request.tokenUsage` and the action's token budget count the whole
   * request, while a request-end hook is still handed only what each run spent.
   */
  spentByModel?: Record<string, ModelUsageEntry>;
  /**
   * The last item index {@link RequestRecord.spentByModel} accounts for. A
   * continuation after the process died counts the model usage its log's
   * block traces carry past this index, since that run settled none. Absent:
   * no settlement counted any, so every trace in the log counts.
   */
  spentThroughItemIndex?: number;
  // BP-030.
  /**
   * The harness runs the request had spent when {@link RequestRecord.spentByModel}
   * was written, as each was last reported. A resume or continuation starts
   * its ledger's total from them, so a reader of the whole request's spend
   * still counts a run an earlier ending handed on. Absent on a record written
   * before it existed: no earlier harness run is carried.
   */
  spentHarnessRuns?: HarnessRunSpend[];
};

// FIX-1661.
/**
 * A request's action result, as its record stores it.
 *
 * Carries the same keys as `ExecutionResult`'s `output` and `error`. The
 * values can differ: the record stores a JSON copy of the output (a `Date`
 * becomes its ISO string, an object key whose value is `undefined` is left
 * out), while an in-process caller of `runAction` receives the live value. An
 * output JSON would otherwise change (`NaN`, `±Infinity`, a function or symbol,
 * an `undefined` array slot, a `Map`, `Set` or `Error`) is not stored at all:
 * `outputNotRecorded`.
 *
 * | Request ended | `result` |
 * |---|---|
 * | `completed` / `incomplete` | `{ output }`; `{}` when the action returned nothing |
 * | `failed` | `{ error }`, plus `output` when the action answered before a completion hook failed the request; `{}` when the writer had no cause |
 * | any of those, output not storable as JSON | `outputNotRecorded: true` in place of `output` |
 * | `aborted` / `interrupted` / `suspended` | absent |
 */
export type RequestActionResult = {
  /** The action block's own return value, stored as JSON. */
  output?: unknown;
  /**
   * The action returned a value that cannot be stored as JSON (a `BigInt`, a
   * cycle), one JSON would silently change (`NaN`, `±Infinity`, a function or
   * symbol, an `undefined` array slot, a `Map`, `Set`, `Error` or other
   * built-in container).
   * The status still landed; only the value was dropped.
   * Distinct from `{}`, which means the action returned nothing.
   */
  outputNotRecorded?: true;
  /** Why the request failed, normalized as `FlowError`'s `code` and `message`. */
  error?: { code: string; message: string };
};

// FIX-1661.
/**
 * Fields {@link RequestStore.setFieldsIfStatus} may write.
 *
 * Derived from {@link RequestRecord} rather than hand-listed, minus the fields
 * that are not a plain part of the record body:
 *
 * - `id` / `version` / `createdAt` — identity and CAS bookkeeping, owned by `set`.
 * - `incarnation` — identity, written once when the record is created.
 * - `state` — has its own versioned verbs (`patchField` / `incField` / `pushToArray`).
 * - `items` — lives in a child table on the persistent adapters, written via `persistItems`.
 * - `updatedAt` — supplied as an explicit argument, mirroring the delta verbs.
 * - The indexed access-path fields (`flowKind`, `flowId`, `userId`,
 *   `sessionId`, `orgId`, `tenantId`) — denormalized into columns by the SQL
 *   adapters.
 *
 * `status` and `result` are writable only together, as a
 * {@link ConditionalStatusTransition}: a final status always lands with the
 * result built for it, so a write carries both or neither.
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

// FIX-1128.
/**
 * A status change a {@link RequestStore.setFieldsIfStatus} write may carry:
 * the record moves to `status` only while its current status is
 * one the predicate allows, decided in the same atomic step.
 *
 * Build it with `settledRecordFields`, which pairs a status with its result.
 * A `result` of `undefined` removes any stored result, the same as a
 * whole-record final-status write does. Adapters that index `status` in a
 * column update the column in the same write.
 */
export type ConditionalStatusTransition = {
  status: RequestStatus;
  result: RequestActionResult | undefined;
};

/**
 * Outcome of {@link RequestStore.setFieldsIfStatus}.
 *
 * `status` is the status the adapter found under the same atomic step that
 * evaluated the predicate, so a caller can pick its own error without a second
 * read that could observe a different record.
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

// FIX-1009.
/**
 * Which sessions a listing returns, by parentage. Three modes, each
 * a **named** value so none is reachable only by omission or by a sentinel:
 *
 * - `"top-level"` — only sessions with no parent, i.e. the ones a person
 *   started. The default (see {@link SessionListOptions.parentage}).
 * - `"all"` — every session, parented or not. Reproduces the unrestricted
 *   behaviour listing had before this option existed; for admin, debug and
 *   recovery callers that genuinely want everything.
 * - `{ parentOf }` — only the children of that one session.
 */
export type SessionParentage = "top-level" | "all" | { parentOf: string };

export type SessionListOptions = {
  /** Broad administrative grouping by definition kind. Not ownership. */
  flowKind?: string;
  /**
   * Exact-owner filter: only records stamped with this flow instance id. A
   * legacy row with no `flowId` never matches, so a caller narrowing by owner
   * sees attributed history only.
   */
  flowId?: string;
  userId?: string;
  // FIX-682.
  /**
   * Tenant filter. See {@link RequestListOptions.tenantId} for the
   * present-vs-absent exact-match semantics — they are identical here.
   */
  tenantId?: string;
  // FIX-1010.
  /**
   * Org filter. Same present-vs-absent exact-match semantics as
   * `tenantId`: present (including an explicit `undefined`) exact-matches
   * NULL-safely, absent applies no filter.
   *
   * The column has been written and indexed on all four adapters since org
   * scope shipped, but nothing could query it until this option existed — so
   * an enumerator would return rows the runtime treats as a different identity
   * (`createExecutionContext` throws `OrgBindingMismatchError` on a cross-org
   * adoption). Additive: every existing caller omits the key and is unchanged.
   */
  orgId?: string;
  // FIX-1009.
  /**
   * Parentage filter. **Omitting this narrows to `"top-level"`** —
   * a caller that asks for nothing gets only the sessions a person started.
   *
   * Note the asymmetry with `tenantId` in this same object, which is the thing
   * a reader pattern-matching the two will get backwards: an absent `tenantId`
   * **widens** (every record passes), an absent `parentage` **narrows**. It is
   * deliberate. An un-tenanted list is an admin read, whereas an un-parented
   * list is the *common* read and has to be safe by default — otherwise every
   * caller written before parented sessions existed silently starts showing
   * internal machinery beside the user's own sessions.
   *
   * Pass `"all"` to opt back into the unrestricted behaviour explicitly.
   */
  parentage?: SessionParentage;
  /**
   * Exact-match filter on top-level session-state fields: a record matches
   * when, for every entry, its `state[field]` is that string. Absent applies
   * no filter. The list route admits only the flow's readonly state fields,
   * which are fixed for a session's life; an adapter filters in its query,
   * never after it. Field names are plain identifiers.
   */
  state?: Readonly<Record<string, string>>;
  // FIX-1010.
  /**
   * Sort key for the returned (and limited) set, descending.
   *
   * - `"updatedAt"` (default) — today's behaviour, byte for byte.
   * - `"createdAt"` — orders by `(createdAt, id)`, both **immutable**, so a
   *   record that is written while a caller pages does not move.
   *
   * The distinction is a paging correctness bound, not a preference: a session
   * record's `updatedAt` is rewritten whenever a run starts on it
   * (`runAction.ts` stamps `latestRequestId` and `updatedAt` together), so
   * under `updated_at DESC` a row can jump to the front of the order between
   * two pages — one record crosses the offset boundary and is never returned,
   * another is returned twice, and the caller cannot detect either. A
   * tie-breaker cannot repair a sort key that mutates.
   *
   * Insertion is still not closed: a record *created* mid-walk lands at the
   * front and shifts later pages by one. Closing that needs keyset paging.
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
   * Session filter. A single id matches by equality; an array matches **set
   * membership**, so a question asked of many sessions at once (which of a
   * session's child runs are unfinished) is one read rather than one read per
   * session. An empty array matches nothing.
   */
  sessionId?: string | readonly string[];
  userId?: string;
  // FIX-682.
  /**
   * Tenant filter. Exact-match isolation with deliberate
   * present-vs-absent semantics, because tenant records and no-tenant records
   * can share a bare `sessionId`:
   * - When the `tenantId` key is **present on the options object** (including an
   *   explicit `undefined`), the store exact-matches it — `undefined` matches
   *   only records with no tenant. This is what isolates cross-turn history.
   * - When the key is **absent**, no tenant filtering is applied (admin/debug
   *   "list everything" callers keep working).
   *
   * `createExecutionContext` and the tenant-isolated routes always pass the key
   * (carrying the current request's tenant, possibly `undefined`).
   */
  tenantId?: string;
  // FIX-1010.
  /**
   * Org filter. Same present-vs-absent NULL-safe exact-match
   * semantics as `tenantId`; see {@link SessionListOptions.orgId} for why the
   * column needed an option at all.
   */
  orgId?: string;
  // FIX-1010.
  /**
   * Status filter. A single status matches by equality (unchanged); an array
   * matches **set membership**, so "is any run of this session
   * non-terminal" is one read rather than one read per member.
   *
   * An empty array matches nothing — it is a filter that excludes everything,
   * not an absent filter.
   */
  status?: RequestStatus | readonly RequestStatus[];
  limit?: number;
  offset?: number;
  // FIX-1010.
  /**
   * Sort key for the returned (and limited) set, descending. `"updatedAt"`
   * (default) preserves prior behavior. `"startedAtMs"` orders by
   * `(request start time, id)` so a `limit`-windowed read selects the
   * most-recently-started requests regardless of later out-of-order metadata
   * writes, and resolves an exact start-time tie deterministically. Adapters
   * that persist `startedAtMs` only inside the record blob order by the
   * equivalent `created_at` column (set to `startedAtMs` at creation, never
   * mutated).
   *
   * `"none"` returns the matching set **unordered**. It is a
   * correctness bound rather than an optimisation: an existence check
   * (`limit: 1` over a status set) that sorts is unbounded in the one
   * dimension it selects on — a session accumulates non-terminal records
   * whenever an approval gate expires, and those are exactly the rows such a
   * check selects, so a trailing sort on an uncovered column grows without
   * bound. Unordered, `limit: 1` stops at the first matching row however many
   * exist. The returned order is the adapter's own and must not be relied on.
   */
  orderBy?: "startedAtMs" | "updatedAt" | "none";
  /**
   * If true, populate `record.items` for each returned record. Default
   * false. Adapters that store items separately (Postgres) avoid an
   * extra query per list when this is false; adapters that store items
   * inline ignore the flag.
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
 * Indicates the expected pre-update version for a CAS write.
 * - A number means "only write if the current stored version equals this"
 * - "any" means "write unconditionally" (used for creates, migrations, and
 *   system writes that fall outside the CAS retry loop)
 * - "absent" means "only write if no record exists at this id" — an existing
 *   record at **any** version, including `0`, is a conflict carrying that
 *   record. On `ResourceStateStore` a **tombstone is a record**, so it
 *   conflicts too.
 *
 * ## `"absent"` is a distinct sentinel, not a re-use of `0`
 *
 * This union is shared by two store families that mean different things by
 * `0`, so create-if-absent needs a spelling that cannot be confused with a
 * version:
 *
 *  - **Scope stores** (`SessionStore`, `RequestStore`, `UserStore`,
 *    `OrgStore`) create records **at version `0`**, so `0` is a real, live
 *    version there and a stored v0 record is live rather than absent.
 *    `expectedVersion: 0` means "the stored version is exactly 0."
 *  - **`ResourceStateStore`** starts its versions at `1`, which leaves its
 *    `0` free to mean "no live row" — create-if-absent, satisfied by a
 *    tombstone as well as a never-existed key.
 *
 * Because the scope stores' `0` is taken, create-if-absent could not be
 * ported to them as a number. `"absent"` means the same thing in both
 * families — "no record exists" — and collides with neither.
 *
 * On the resource side that makes `"absent"` the **stricter** of two create
 * expectations rather than a synonym for `0`: `0` admits a tombstone (which
 * is what recreating a deleted resource needs) and `"absent"` refuses one
 * (which is what stops a read-modify-write that never saw the resource from
 * undoing a delete). `ResourceStateStore.delete` still refuses the word
 * outright, so it never acquires a second, verb-dependent meaning.
 *
 * Two consequences for anyone branching on this type:
 *  - `expectedVersion !== "any"` no longer implies `typeof === "number"`.
 *    Narrow with `typeof expectedVersion === "number"` wherever the body
 *    does arithmetic or binds the value to a SQL parameter.
 *  - The CAS delta verbs read-modify-write an existing record, so `"absent"`
 *    is meaningless there and **throws** rather than conflicting.
 *
 * Defined once in `@flow-state-dev/contracts` beside the write-version guards
 * that consume it, and re-exported here: one declaration, not an alias.
 */
export type { ExpectedVersion };

/**
 * Outcome of a CAS-aware `Store.set`. Encodes conflict as data rather than
 * throwing so retry loops stay on the hot path. On conflict the store returns
 * the current value and version so the caller can refresh its cache and
 * re-apply the mutator.
 */
export type SetResult<TRecord> =
  | { ok: true; version: number; record?: TRecord }
  | {
      ok: false;
      conflict: { currentValue: TRecord | undefined; currentVersion: number };
    };

// FIX-85; FIX-83.
/**
 * Optional CAS-aware delta verbs adapters may implement to avoid full-record
 * UPDATEs on single-field scope-state writes. All verbs target the record's
 * `state` slice — `path` is a key sequence (`["count"]`, `["foo", "bar"]`)
 * relative to `state`, not to the record root.
 *
 * Adapters MAY implement none, some, or all of these. The CAS persist
 * callback feature-detects per call and falls back to `set` with the full
 * record when a verb is absent (capability advertisement). Once Upstash and
 * Mongo adapters ship, they implement the verbs as
 * required — the optional-in-v1 stance is a migration concession to existing
 * SQLite and filesystem adapters.
 *
 * Concurrency contract is identical to `set`: the write applies only when
 * the current stored version equals `expectedVersion` (or always when
 * `"any"`). Returns the new version on success, or the current record/
 * version on conflict.
 *
 * One exception: every verb here read-modify-writes an **existing** record,
 * so `expectedVersion: "absent"` is meaningless and **throws** rather than
 * conflicting. A conflict would send the caller into a retry loop that can
 * never converge; a throw names the programming error at the call site.
 * `set(id, record, "absent")` is how a record is created.
 *
 * `updatedAt` is caller-supplied (matching `set`, where it travels inside
 * the record). Adapters MUST write it as given so the caller's local cache
 * of the record stays consistent with what's persisted.
 */
export interface DeltaStoreOps<TRecord> {
  /**
   * Replace the value at `path` inside the record's `state` slice. Equivalent
   * to a shallow merge of `{ [path[0]]: value }` into `state` for depth-1
   * paths. The remainder of the record (other state fields, metadata,
   * top-level columns) is preserved unchanged.
   */
  patchField?(
    id: string,
    path: string[],
    value: unknown,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Atomically add `delta` to the numeric value at `path` inside `state`.
   * Treats a missing key or `null` as `0`; throws via the adapter's normal
   * error surface, writing nothing, if a value is already present and is not
   * a number. Other record fields are preserved unchanged.
   */
  incField?(
    id: string,
    path: string[],
    delta: number,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Append `values` (in order) to the array at `path` inside `state`. Treats
   * a missing key as an empty array; throws via the adapter's normal error
   * surface if a value is already present and is not an array, including
   * `null`. Other record fields are preserved unchanged.
   */
  pushToArray?(
    id: string,
    path: string[],
    values: unknown[],
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<TRecord>>;

  /**
   * Remove the value at `path` inside the record's `state` slice. For a
   * depth-2 path `["field", "key"]` this deletes `state.field.key`, leaving
   * sibling keys intact. A missing key is a no-op (version still bumps).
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
   * Write `value` when the stored record's version matches `expectedVersion`.
   * Returns the new version on success or the current stored value/version on
   * conflict. The `version` field on `value` is the NEW version to persist.
   *
   * `expectedVersion` accepts three things, and the scope stores' reading of
   * `0` is the one that differs from `ResourceStateStore` (see
   * {@link ExpectedVersion}):
   *
   * | Value | Writes when |
   * |---|---|
   * | `"any"` | Always. Last write wins |
   * | a number | The stored version equals it. **`0` means "stored at version 0"** — scope records are *created* at `0`, so a v0 record is live, not absent |
   * | `"absent"` | No record exists at this id. An existing record at any version, `0` included, is a conflict carrying it |
   *
   * `"absent"` is how a caller wins or loses a create race rather than
   * silently overwriting: a `get`-then-`set` cannot, because nothing stops a
   * second writer between the two calls.
   *
   * `delete` is a hard delete with no tombstone, so a recreated id may reuse
   * versions. An observer holding a pre-delete version can therefore match
   * the record that replaces it — stated rather than defended, and the reason
   * this store's versions are not a substitute for identity.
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
  // FIX-1026; FIX-1735; FIX-1750.
  /**
   * See `SessionStore.set` for CAS semantics.
   *
   * **`set` ignores {@link RequestRecord.abortRequested} in both directions**:
   * the stored value survives a full record that omits it, and a
   * full record that carries it cannot set one. Adapters must hold this
   * themselves — the compiler will not, because the field is still on the
   * record type for reading. An adapter that "helpfully" honours the field on
   * `set` reintroduces the hazard the rule exists to remove: every full-record
   * writer builds `{ ...heldRecord, ...patch }` from a snapshot that predates
   * the flag, so honouring it means erasing a cancellation nobody intended to
   * touch. Write it with {@link RequestStore.setFieldsIfStatus}.
   *
   * **A `set` whose record leaves `items` off keeps the stored items**.
   * The request-state write is a full-record write built from the
   * snapshot the run took when it started, so it leaves `items` off rather
   * than hand back that snapshot's. An adapter that keeps items on the record
   * and replaces the whole record on `set` would drop every item persisted
   * since: carry the stored `items` through when `value.items` is absent
   * (the in-memory and filesystem adapters use `withHeldItems`). A record
   * that carries `items` may still replace them.
   *
   * **A `set` that settles a request lands the `items` it carries in the same
   * write as its status**, so no reader sees a final status
   * without the items it settled with. An adapter that keeps items apart from
   * the record row writes them in the row write's transaction, and only if
   * that write lands. A `set` with a non-terminal status may leave `items` to
   * {@link RequestStore.persistItems}, as the SQL pair does: it is built from
   * a record read earlier, so its items can be older than ones persisted
   * since.
   */
  set(
    id: string,
    value: RequestRecord,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<RequestRecord>>;
  /**
   * Delete the request and everything stored under its id: the record, its
   * items, its stream events and its runOnce results. Request ids can be
   * caller-supplied, so a later request may take a deleted id, and anything
   * left under it would be replayed to that request's owner.
   *
   * Remove the record last, and only after every child delete has finished
   * and succeeded: a failure then leaves a retryable delete, and nothing is
   * left without an owner. Wait out event and item writes already in flight
   * for the id, so none of them lands after the delete.
   */
  delete(id: string): Promise<void>;
  /**
   * {@link RequestStore.delete}, only while the request's status is one of
   * `allowedStatuses`: the status check and the delete are one atomic step
   * inside the adapter, the way {@link RequestStore.setFieldsIfStatus} gates
   * a write. A caller that judged a record by its status (retention judging a
   * past turn evictable) deletes it only if it is still in that status, so a
   * request that started running in between (a re-driven `interrupted` one)
   * keeps its record, items, events and runOnce results.
   *
   * Writes already in flight for the id are waited out but not dropped first:
   * when the predicate fails they belong to a run that is still going.
   *
   * Returns the status found under the same step, with the outcomes of
   * {@link ConditionalWriteResult}: an absent record is never a match.
   */
  deleteIfStatus(
    id: string,
    allowedStatuses: readonly RequestStatus[]
  ): Promise<ConditionalWriteResult>;
  list(options?: RequestListOptions): Promise<RequestRecord[]>;

  // FIX-811; FIX-1735; FIX-839.
  /**
   * Persist the current items for an in-progress request.
   * Non-blocking from the caller's perspective — the backend handles async flushing.
   * The write that settles a request carries its final items itself (see
   * {@link RequestStore.set}); this is the path for items while it runs.
   *
   * Merge-by-id contract: persisting items MUST union the supplied
   * items into the stored set by `id` (last-write-wins per id), never replacing
   * the full set. Order is preserved — existing items keep their position, new
   * ids append. This lets a same-request continuation (suspend → resume under
   * the same id) persist only its post-resume items while a `get` still returns
   * the full pause→continue history. The in-memory and filesystem adapters
   * merge onto the record (`mergeItemsById`); the SQL adapters UPSERT. Items
   * persisted while the request runs are readable before it settles.
   *
   * Content-update contract: "last-write-wins per id" is by item
   * CONTENT, not object reference. The runtime mutates a single item object in
   * place across its lifecycle (e.g. a block_trace `in_progress → completed`),
   * so an adapter that diffs incrementally by object reference would drop the
   * later write and leave stale content persisted — defeating resume
   * memoization. Re-persisting an id whose fields changed MUST write the
   * latest content. Enforced by the cross-store conformance suite.
   */
  persistItems(requestId: string, items: RuntimeItem[]): void;

  /**
   * Wait for all pending item persistence writes to complete, so none lands
   * after a later write. Draining these is all it does: a settling `set`
   * lands its own items and does not depend on a flush before it.
   */
  flushItems(requestId: string): Promise<void>;

  // FIX-2676.
  /**
   * The request's run has finished writing under `requestId`, however it
   * ended: drop what the store keeps in memory to make that request's item
   * writes incremental (the persistent adapters remember the content they
   * last wrote per item). Item writes still queued for the request land
   * first, so none is lost and none puts the memory back afterwards.
   *
   * The runtime calls it once the last live attempt of the request in this
   * process has ended, after everything that attempt writes past its
   * terminal status (`request.onFinished`, side-chain drains, request-end
   * hooks). A write under the id after this still lands, in full.
   *
   * Optional: a store that keeps no per-request item state omits it.
   */
  releaseItemTracking?(requestId: string): Promise<void>;

  // FIX-685.
  /**
   * Count the items persisted for a request without materializing them.
   * Matches what `get(id)` would surface as `items.length` — including the
   * legacy dual-read union of pre-migration blob items with child-table
   * rows — but adapters with a dedicated items table answer with an indexed
   * COUNT instead of loading item payloads. Returns 0 for an
   * unknown request. Reflects flushed writes only; callers that just
   * persisted items should `flushItems` first.
   */
  countItems(requestId: string): Promise<number>;

  // FIX-1026.
  /**
   * Whether cancellation has been requested for this request.
   *
   * The narrow read behind the running process's abort poll: it answers the
   * one question the poll asks without materializing the request. Same
   * motivation and same obligation as {@link RequestStore.countItems} — a
   * question about a request that adapters answer with a primary-key lookup
   * rather than by loading payloads.
   *
   * **Required, and O(1) in item count on every adapter.** This runs on the
   * heartbeat tick for the life of every request, so an implementation that
   * reads the record — and therefore deserializes a monotonically growing item
   * array — turns a long detached run into quadratic work, on exactly the
   * workload the poll exists to serve. `get()` is not an acceptable
   * implementation on any adapter whose `get()` carries items.
   *
   * Returns `false` for an unknown request: a request that is gone is not
   * abort-requested, and the caller's timer is about to be cleared anyway.
   */
  isAbortRequested(requestId: string): Promise<boolean>;

  // FIX-1026; FIX-1128.
  /**
   * Apply `fields` to a request only while its status is one of
   * `allowedStatuses`, evaluating the predicate and the write as one atomic
   * step inside the adapter.
   *
   * The verb `RequestStore` was missing. Two things make it necessary rather
   * than convenient:
   *
   * - **`set` cannot express it.** `set` takes a whole record, so writing one
   *   field means read-modify-write, and every full-record writer already
   *   carries fields it never intended to touch.
   * - **`expectedVersion` cannot express it either.** The predicate that
   *   matters is about *status*, and terminal transitions go through a `set`
   *   with `"any"` that persists `version` **unchanged**. A version-checked
   *   write therefore still validates after a terminal commit and resurrects a
   *   dead record. No amount of version arithmetic reaches a status.
   *
   * Deliberately general — the predicate and the field set are parameters, not
   * an abort-shaped `markAborted()` — because the same shape is
   * *"change these fields only if the record is still in this state."*
   *
   * `fields` may also move the status (a {@link ConditionalStatusTransition}): the record moves from an allowed status to `fields.status` in
   * the same atomic step, with the paired `result`. This is how the
   * stale-request sweep marks a request `interrupted` without overwriting one
   * that finished between its read and its write. The returned `status` is
   * still the status found, before the move.
   *
   * Distinct from {@link DeltaStoreOps.patchField}, which addresses the
   * record's `state` slice under a *version* predicate. This addresses
   * top-level record fields under a *status* predicate; the two sit beside
   * each other rather than one generalizing the other.
   *
   * An empty `allowedStatuses` matches nothing, and an absent record is never
   * a match — see {@link ConditionalWriteResult} for the three outcomes.
   *
   * `expectedIncarnation`, when given, fences the write to the request a
   * caller already read: a record at `id` whose incarnation differs is a
   * different request (the id was deleted and taken again), and is reported
   * exactly as an absent one, `{ applied: false, status: undefined }`, with
   * nothing written. A caller that checked who owns the record passes that
   * record's `resolveRequestIncarnation(record)`, so the write cannot land on a
   * record that check never saw.
   *
   * The store compares it with the stored record's incarnation resolved the
   * same way — its `incarnation`, or `legacy_<createdAt>` when that is absent or
   * null — inside the same atomic step as the status check. Never compare
   * `createdAt`: two requests under one id can share a millisecond, and a
   * same-owner hand-off rewrites it while keeping the incarnation.
   */
  setFieldsIfStatus(
    id: string,
    fields: ConditionalRequestFields,
    allowedStatuses: readonly RequestStatus[],
    updatedAt: number,
    expectedIncarnation?: string
  ): Promise<ConditionalWriteResult>;

  /**
   * Persist a stream event for a request.
   * Non-blocking — the backend handles async flushing.
   * Events are stored in sequence order for cursor-based replay.
   */
  persistEvents(requestId: string, events: RequestStreamEvent[]): void;

  /**
   * Wait for all pending event persistence writes to complete.
   * Called before the terminal patchRequestRecord.
   */
  flushEvents(requestId: string): Promise<void>;

  /**
   * Retrieve persisted stream events for a request.
   * Returns events sorted by sequence_number. When `fromSequence` is
   * provided, only events with `sequence_number > fromSequence` are
   * returned; omitting it returns the full log (used by the
   * completed-request replay path).
   */
  getEvents(requestId: string, fromSequence?: number): Promise<RequestStreamEvent[]>;

  /**
   * Yields events for a request as they are persisted. Catch-up replay
   * covers events with `sequence_number > options.fromSequence`; the live
   * phase yields events as they arrive until the iterator aborts, sees a
   * terminal request status, or hits the liveness timeout. The "close"
   * path is `signal.abort()`; there is no separate `.close()` method.
   *
   * Backends without a cross-process push primitive (SQLite, filesystem,
   * Postgres-without-`liveTailPool`) poll. Memory uses an in-process bus
   * shared with the persistence path.
   */
  subscribeToEvents(
    requestId: string,
    options: SubscribeToEventsOptions
  ): AsyncIterableIterator<RequestStreamEvent>;

  // FIX-402.
  /**
   * Lookup the memoized result of a `ctx.runOnce(key, fn)` call.
   * Returns `{ found: false }` when no record exists for this `(requestId,
   * key)` pair. The stored value is opaque JSON — the caller is responsible
   * for any type coercion. Implementations should treat misses as cheap
   * and not allocate on miss.
   */
  getRunOnceResult(
    requestId: string,
    key: string
  ): Promise<{ found: boolean; value?: unknown }>;

  // FIX-402.
  /**
   * Persist the result of a `ctx.runOnce(key, fn)` call. The
   * value replaces any prior record for this `(requestId, key)` pair —
   * callers serialize execution per key so a late writer overwriting an
   * earlier success is benign (they computed the same fn).
   */
  setRunOnceResult(
    requestId: string,
    key: string,
    value: unknown
  ): Promise<void>;
}

/**
 * Options for `RequestStore.subscribeToEvents`. `fromSequence` is required
 * — a subscriber that has seen nothing passes `0`. Optionality would
 * invite the bug where a reconnecting client with a stale `Last-Event-ID`
 * accidentally re-receives the entire log.
 */
export interface SubscribeToEventsOptions {
  /** Subscriber's last-seen sequence number; `0` means no events seen. */
  fromSequence: number;
  /** Aborts the subscription cleanly when the SSE client disconnects. */
  signal?: AbortSignal;
  /**
   * If no events arrive in this window AND no terminal status is observed
   * in the store, the iterator yields a synthetic `request.interrupted`
   * event (not persisted) and closes. Default `30000`. Ignored for the
   * in-memory store, where there is no cross-process death scenario.
   */
  livenessTimeoutMs?: number;
  /**
   * Per-subscription bounded queue capacity. On overflow the iterator
   * throws `StoreSubscriptionError("backpressure_overflow")`. Default
   * `1000`.
   */
  maxPendingEvents?: number;
  // FIX-811.
  /**
   * When `true`, a `request.suspended` event is treated as a checkpoint, not
   * a stream terminal: the iterator yields it and keeps following the request.
   * Set by the attach route only when a continuation lease is held,
   * so a same-request continuation (resume / crash-recovery `continue`) can be
   * streamed through to its real terminal. The true terminals
   * (`completed`/`failed`/`incomplete`/`aborted`) still end the iterator, and
   * the route closes the wire if a later suspension lands with the lease gone
   * (the continuation re-suspended). Default `false` — a paused request's
   * stream still ends at `suspended`.
   */
  followThroughSuspend?: boolean;
  /**
   * The caller's fence against a request id changing hands mid-stream. Ids
   * are caller-supplied, so between authorizing this stream and any read the
   * iterator makes after an await, the request can be deleted and another
   * owner's request take the id. An adapter calls this after every read that
   * returned events and before yielding any of them; when it resolves
   * `false` (or throws) the iterator yields none of that batch and ends, as
   * for a request that is gone. Absent means no fence. The route passes one
   * that compares the record's incarnation with the one it authorized.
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
  // FIX-682.
  /**
   * Bare tenant id this request runs under. Carried so recovery can
   * re-dispatch the retry within the same tenant's session. Undefined for
   * single-tenant requests.
   */
  tenantId?: string;
  /** Inbound transport provenance — see `RequestRecord.source`. */
  source: string;
  input?: unknown;
  metadata?: Record<string, unknown>;
  startedAt: number;
  lastHeartbeatAt: number;
  // FIX-999; BP-030.
  /**
   * When the entry was registered at enqueue time for an EXTERNAL runner
   * and no worker has claimed it yet.
   *
   * Present means "accepted into a queue, not yet being worked on". For such an
   * entry `lastHeartbeatAt` measures how long the job has waited, not how long
   * ago a worker died — nothing is beating for it because nothing is running
   * it. Reading that age as death is how a valid queued job gets marked
   * `interrupted` and re-dispatched alongside the job the queue still holds.
   *
   * **Absent means claimed (or in-process), which is the legacy shape.** An
   * entry written before this field existed, and every entry `runAction`
   * writes, omits it and is governed by `lastHeartbeatAt` exactly as before.
   * Guard with `!= null`, never truthiness — `0` is a valid instant.
   *
   * The claim transition needs no separate write: `runAction` re-registers the
   * whole entry when the worker picks the job up, and that replacement simply
   * has no `queuedAt`.
   */
  queuedAt?: number;
};

export interface ActiveRequestRegistry {
  // FIX-999.
  /**
   * Whether entries written by one process are visible to every other process
   * in the deployment.
   *
   * Read it with {@link isRegistrySharedAcrossProcesses}, never directly:
   * **absent means NOT shared.** An adapter compiled against the older contract
   * declares nothing, and treating that silence as "shared" is precisely the
   * wrong direction — a per-process registry makes another process's healthy
   * request look absent, and absence reads as "not running".
   *
   * Only the liveness enablement gate consumes this. An adapter that cannot tell
   * from its own construction — a filesystem or SQLite registry that might sit on
   * a shared volume or in a per-process temp dir — declares `false`. The answer
   * is a property of the CONSTRUCTED store, not of the adapter's package name.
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

// FIX-1068.
/**
 * The scope kind a resource row is STORED under.
 *
 * Wider than {@link ContentScopeType}, which is the scope a resource is
 * DECLARED at. The two differ for exactly one case: a session-scoped resource
 * marked `sharedToLineage` stores in the `lineage` space, addressed by the
 * lineage rather than by a session.
 *
 * They are separate types rather than one widened type because they answer
 * different questions, and because a lineage bucket must not be expressible
 * where a declared scope is expected. Keeping the lineage space out of
 * `session` is the whole point: session scope ids are caller-chosen, so a
 * lineage bucket sharing that space is one a caller can occupy by picking a
 * session id.
 *
 * Adapters treat this as an opaque string — it is a plain `TEXT` column with no
 * constraint — so widening it needs no schema change and no migration.
 */
export type StorageScopeType = ContentScopeType | "lineage";

/**
 * Separates resource content persistence from scope record persistence.
 *
 * Content is addressed by (scopeType, scopeId, resourceKey). This allows
 * adapters to store content independently of metadata — e.g., SQL metadata
 * with blob storage for content, or individual files on the filesystem.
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
   * `keyPrefix`. The match is on the start of the key string: whole path
   * segments (`notes/shared/`) or part of a name (`notes/sh`); `/` is not
   * special. An empty `keyPrefix` returns all keys in the scope
   * (equivalent to `getAll`). Used during context initialization to load
   * only the content a flow declares — fixed resources by exact key, and
   * collections by their pattern prefix.
   */
  getByPrefix(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, string>>;

  /** Delete all content for a scope instance. Used during scope record deletion. */
  deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void>;
}

/**
 * Phantom brand for {@link VersionedResourceState}. Declared, never defined —
 * it exists only in the type system and is absent from every runtime value.
 */
declare const versionedResourceStateBrand: unique symbol;

/**
 * A live resource state row together with the CAS version it was read at.
 *
 * The version is what makes a read usable as the basis for a conditional
 * write: pass it back as `set`'s `expectedVersion` and the write lands only
 * if nobody moved the key in between. `undefined` from a read means "no live
 * row" — an absent key and a tombstoned one are indistinguishable to readers
 * by design (see {@link ResourceStateStore}).
 *
 * ## Why this type is branded
 *
 * Structurally, `{ state, version }` is a perfectly good `JsonObject`. That
 * made every missed unwrap a *silent* bug rather than a compile error — handing
 * `{ state, version }` where the state itself was expected typechecked
 * cleanly and produced the wrong value downstream. The phantom brand below
 * breaks that assignability: its declared type is a `unique symbol`, which is
 * not a `JsonValue`, so `VersionedResourceState` (and any `Record` of them) is
 * no longer assignable to `JsonObject`. Use {@link toBareState} / {@link toBareStates}
 * to project down; forgetting to is now a type error.
 *
 * The property is optional and never written, so constructing a versioned read
 * stays a plain object literal — adapters pay nothing for the brand. It does
 * not defend against an explicit `as` cast, which remains the caller's
 * assertion to make.
 */
export type VersionedResourceState = {
  /**
   * Phantom. Never present at runtime — see the note above. The key is a
   * string rather than the symbol itself on purpose: a `JsonObject`'s index
   * signature only constrains string keys, so a symbol-keyed brand would be
   * ignored by the assignability check this exists to fail.
   */
  readonly __versionedResourceState?: typeof versionedResourceStateBrand;
  /** The stored state. A tombstone is never returned, so this is always live. */
  state: JsonObject;
  /** Monotonic per key, never reused — see {@link ResourceStateStore}. */
  version: number;
};

/**
 * One declared index's values for one row, as a `set` carries them.
 *
 * Index entries let a collection be looked up by a field outside its key. The
 * engine computes them from the app's declared indexes; a store only keeps
 * them in step with the row and answers lookups. See
 * {@link ResourceStateIndexes}.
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
 * The index verbs a store may implement. A store implements all four or none;
 * without them the engine answers a lookup by scanning the scope's rows.
 *
 * ## The rule every verb keeps
 *
 * Entries are a **superset**: every live row the collection covers has its
 * entries once the index is built, and an entry may outlive the value that
 * made it. The engine re-checks each hit against its row, so a stale entry is
 * never returned, and a missing one could never be recovered. So:
 *
 * - A successful `set` makes the key's entries exactly the ones it lists, in
 *   the row's own commit. A `set` that conflicts changes no entry.
 * - A successful `set` also clears the build marker of every index in the
 *   scope whose collection pattern matches the key and that the call does not
 *   list: a writer that does not know an index cannot keep it whole, so the
 *   next lookup rebuilds it. A `set` that conflicts clears nothing.
 * - `delete`, `deleteAll` and `purgeTombstones` remove the entries of the
 *   rows they tombstone or reclaim. They leave markers alone: a row that is
 *   not live needs no entry.
 * - A build only adds entries. It never replaces them, because a live write
 *   may land while it scans.
 *
 * Scopes are isolated: nothing here reads or clears another scope's entries
 * or markers.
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
   * Record that a build of `index` has begun in this scope (its state becomes
   * `building`). Returns the build's token, which `completeBuild` must pass
   * back: a later `beginBuild` replaces the marker with a new token.
   */
  beginBuild(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string
  ): Promise<string>;

  /**
   * Add `entries` and mark the index `built`, in one commit, only if the
   * `building` marker `build` began is still there. Returns whether it did.
   * When a write cleared that marker during the scan, nothing is written,
   * even if a later build has begun since; the next lookup builds again.
   */
  completeBuild(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string,
    build: string,
    entries: ResourceIndexBuildEntry[]
  ): Promise<boolean>;

  /** The keys with an entry of `value` for `index`, in this scope, in ascending key order. */
  findKeys(
    scopeType: StorageScopeType,
    scopeId: string,
    collection: string,
    index: string,
    value: string
  ): Promise<string[]>;
}

// FIX-689.
/**
 * Separates resource state persistence from scope record persistence.
 *
 * State is addressed by (scopeType, scopeId, resourceKey) — the same scheme as
 * `ContentStore`, and covers both single-resource and collection-instance
 * state uniformly. Each resource's state is a `JsonObject` written under its
 * own key, so a mutation to one resource never rewrites the whole scope
 * record. It shares `ContentStore`'s keyed storage pattern, but the
 * two stores deliberately diverge on concurrency — see below.
 *
 * ## Concurrency: compare-and-swap, not last-write-wins
 *
 * Every write carries an {@link ExpectedVersion} and returns a
 * {@link SetResult}, so a caller can tell whether its write actually landed.
 * This is the one place this store differs from `ContentStore`, and the
 * difference is deliberate: LWW is right for content, because nothing merges
 * a document body against a prior read. It is wrong for structured state that
 * concurrent workers read-modify-write, which is what resource state became
 * when it started backing task boards. One addressing scheme, two access
 * patterns, two concurrency models.
 *
 * Two semantics diverge from the scope stores that share these types, and
 * both are deliberate:
 *
 *  - **`expectedVersion: 0` means "no live row"** — it is create-if-absent,
 *    and it is satisfied by a tombstoned key as well as a never-existed one.
 *    `"absent"` is the stricter form and is refused by a tombstone, which is
 *    how a write that never observed the key is kept from undoing a delete.
 *  - **Some conflicts are terminal, not retryable.** A conflict against a
 *    tombstone must not be retried into a resurrection, and a losing
 *    create-if-absent must not be retried into an overwrite. Callers drive
 *    this store through the resource CAS driver, not `runWithCAS`.
 *
 * ## Lifecycle and version semantics
 *
 * | Rule | Behaviour |
 * |---|---|
 * | Lifecycle | `live` (visible) or `deleted` (tombstone: invisible, version retained) |
 * | Reads | `get` / `getAll` / `getByPrefix` return **live rows only**. A tombstone reads exactly like an absent key |
 * | Snapshots | Every state crossing the boundary is a **deep copy**, both ways: what a read returns, what a caller passed to `set`, and a conflict's `currentValue`. Mutating any of them never changes the stored row — the version has to witness the value, so no path may change a value without bumping a version |
 * | Snapshot timing | `set` captures its value **before it yields** — on the synchronous run-up to the adapter's first `await`, never behind a lock or a microtask. A mutation the caller makes while the returned promise is still in flight must not be the one that commits. Serializing *eventually* is not enough: by the time a deferred body runs, the caller has had control back |
 * | Version | First create writes `1`; each committed write bumps by 1; **never reused**. A recreate continues from the tombstone's version + 1 |
 * | `delete` | Retains the version, drops the payload (stores `{}`), marks `deleted`. The version is the only thing a tombstone carries |
 * | `deleteAll` | Bulk-marks every live key in the scope `deleted`. A scope operation, so it takes no expected version |
 * | `purgeTombstones` | Removes the scope's tombstoned rows outright and touches no live one. The only operation that reclaims a tombstone, and the one a scope's **re-creation** performs |
 * | Retention | **The store never reclaims a tombstone on its own** — no sweep, no TTL, in any scope. Only an explicit `purgeTombstones` removes one |
 * | Legacy rows | A row written before versioning reads as **live at version 1** — never as absent |
 * | Version domain | A numeric `expectedVersion` must be a **non-negative integer**. Negative, fractional, `NaN` and `Infinity` **throw** — a programming error, not a lost race, so it is never folded into a conflict |
 *
 * Retention is what closes the delete/recreate ABA **within one incarnation of
 * a scope id**: because a tombstone keeps its version, an observer holding a
 * pre-delete version never matches the row that replaces it. Nothing ages a
 * tombstone out, so that guarantee does not weaken with time.
 *
 * It is `purgeTombstones` — and only that — which gives those versions back,
 * which is why it is not something teardown does. See its own doc for the
 * trade it makes and why a scope's re-creation is the one caller entitled to
 * make it.
 *
 * ## Per-adapter guarantee
 *
 * Real CAS on memory, SQLite and Postgres. The filesystem adapter compares
 * under a per-key mutex held on the store **instance**, so it closes the
 * in-process race but does **not** protect two OS processes over one
 * directory. Stated rather than implied.
 */
export interface ResourceStateStore {
  /**
   * Read a single resource's live state and its version, or `undefined` when
   * there is no live row. A tombstoned key returns `undefined`, exactly like
   * a key that never existed.
   */
  get(
    scopeType: StorageScopeType,
    scopeId: string,
    resourceKey: string
  ): Promise<VersionedResourceState | undefined>;

  /**
   * Write a single resource's state if `expectedVersion` still holds.
   *
   * - A number writes only when the current **live** version equals it.
   * - `0` is create-if-absent: it succeeds when there is no live row
   *   (never existed, or tombstoned) and conflicts against a live one.
   * - `"absent"` is the stricter create: it succeeds only when there is no
   *   row **at all**, so a tombstone conflicts. Pass it when the write must
   *   not be the thing that brings a deleted key back.
   * - `"any"` writes unconditionally — the opt-out, and the posture every
   *   caller that has not adopted CAS passes explicitly.
   *
   * A number outside that domain — negative, fractional, `NaN`, `Infinity` —
   * throws rather than conflicting. The type admits it; the contract does not.
   *
   * On conflict, `conflict.currentValue` is the current live state or
   * `undefined` when the row is tombstoned, and `conflict.currentVersion` is
   * the version now stored. A caller must treat an `undefined` current value
   * as "deleted" and stop — never as "reuse what I had cached".
   *
   * `options.indexEntries` carries the row's index entries. A store with
   * {@link indexes} commits them with the row (see
   * {@link ResourceStateIndexes} for the rule); one without ignores them.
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
   * Tombstone a single resource's state if `expectedVersion` still holds.
   * Takes a version like every other write, so a delete chosen from a stale
   * snapshot conflicts instead of tombstoning a newer generation.
   *
   * The row keeps its version and drops its payload. Deleting an absent or
   * already-tombstoned key is an idempotent success — an absent key reports
   * `version: 0`, consistent with `0` meaning "no live row" everywhere else in
   * this contract. That is not a version any row holds, so never carry it
   * forward as the basis for a later write.
   *
   * `"any"` and a positive version part company when a delete finds nothing to
   * remove and a live row appears before it can say why. `"any"` asserts
   * nothing about versions, so "there was no live row" is already the whole
   * answer to what it asked: the call linearizes there, a recreate that lands
   * afterwards belongs to a later story, and the result is an idempotent
   * success reporting `version: 0` — never the recreated row's version, which
   * names a live row this delete did not remove. A positive `expectedVersion`
   * asserted something that did not hold at that same point, so it conflicts,
   * carrying the version now stored. Both halves matter: collapsing them into
   * "always succeed" hides a real lost race, and collapsing them into "always
   * conflict" reports one to a caller that opted out of versions entirely.
   */
  delete(
    scopeType: StorageScopeType,
    scopeId: string,
    resourceKey: string,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<JsonObject>>;

  /**
   * Read all live state for a scope instance, each entry carrying its
   * version. Used by full-scope reads (`/state`, debug snapshot).
   */
  getAll(
    scopeType: StorageScopeType,
    scopeId: string
  ): Promise<Record<string, VersionedResourceState>>;

  /**
   * Read every live state entry in a scope whose resourceKey starts with
   * `keyPrefix`, each carrying its version. The match is on the start of the
   * key string: whole path segments (`notes/shared/`) or part of a name
   * (`notes/sh`); `/` is not special. An empty `keyPrefix` returns all
   * live keys in the scope (equivalent to `getAll`). Used during context
   * initialization to load only the state a flow declares — fixed resources
   * by exact key, collections by their pattern prefix.
   */
  getByPrefix(
    scopeType: StorageScopeType,
    scopeId: string,
    keyPrefix: string
  ): Promise<Record<string, VersionedResourceState>>;

  /**
   * Tombstone all live state for a scope instance, retaining each key's
   * version. Used during scope record deletion. A scope operation rather than
   * a key operation, so it carries no expected version.
   *
   * Note the limit this honestly does not close: a create of a key that never
   * existed can still land after this returns, because a bulk mark only
   * touches rows that already exist and `expectedVersion: 0` is satisfied by
   * a never-existed key. Closing that needs a scope generation, not a per-key
   * predicate.
   */
  deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void>;

  // FIX-1000.
  /**
   * Remove a scope instance's **tombstoned** rows outright, so each of those
   * keys reads as one that was never written. Live rows are not touched, and
   * a scope with no tombstones is unchanged.
   *
   * This is **not** teardown; `deleteAll` is. This is what a scope's
   * **re-creation** calls, and the two differ on exactly what `"absent"`
   * tests for. After `deleteAll` a deleted key is still a row, so a write from
   * a context that never saw it live is refused and a delete stays deleted.
   * After this, there is no row, so such a write creates the key.
   *
   * Both are needed because scope ids are caller-supplied and reusable. A
   * session id like `chat-42` can be deleted and used again, and the session
   * store keeps no tombstone of its own, so the id really is free. Without
   * this at that point the dead incarnation's tombstones outlive it and make
   * every **static** resource in the new one permanently unwritable — a static
   * `ResourceRef` has no create-if-absent verb to escape through, unlike a
   * collection instance.
   *
   * Why tombstones only, rather than the whole scope: a tombstone's only
   * effect is to refuse writes, so removing one when it has stopped applying
   * costs nothing. A live row is data. State written under a scope id before
   * that scope's record exists is a real pattern — pre-seeding, and a
   * partially-failed teardown — and a blanket purge would silently delete it
   * on the next create.
   *
   * The trade, stated rather than implied: a purged key's version restarts at
   * `1`, so a straggler from the previous incarnation holding version `N` can
   * match a row in the new one. Two things keep that narrow. It opens only
   * once a scope has been deliberately re-created under a reused id — never
   * during the delete itself, where retention still holds. And it is the same
   * residual `deleteAll` already documents: separating incarnations rather
   * than merely detecting them needs a scope generation, not a per-key
   * predicate.
   *
   * Callers own the ordering, and it matters: a caller that reclaims on scope
   * creation must reclaim **first** and create second. There is no transaction
   * across the two stores, so a create that commits ahead of a reclamation
   * which then fails leaves a live scope over intact tombstones with nothing
   * left to retry it — the permanent version of the very bug this closes.
   * Reclaiming first commits nothing until it has succeeded, and reclaiming
   * twice is a no-op.
   *
   * That order has its own known limit, and it is not a small one. A caller
   * that reclaims and then loses the create has removed tombstones under a
   * scope somebody else owns, and a later ordinary write at `"absent"` — which
   * is what every fresh context sends for a key it holds no version for — then
   * finds no row and recreates the key. Checking for an existing record first
   * narrows this to a true create race but cannot close it; only a **scope
   * generation** can, which is tracked separately ("A create
   * racing session deletion lands in a purged, caller-reusable scope — fence
   * the scope generation"). Callers must know they are choosing between that
   * and the permanent brick the other order causes.
   */
  purgeTombstones(scopeType: StorageScopeType, scopeId: string): Promise<void>;

  /**
   * The index verbs, when this store keeps index entries. Absent on a store
   * that does not (memory, filesystem): the engine answers a lookup there by
   * scanning, with the same result.
   */
  indexes?: ResourceStateIndexes;

  /**
   * One collection's live rows across every session one owner has, a page at
   * a time ({@link AcrossSessionsQuery}). Absent on a store built without the
   * session store it joins to: the engine then refuses the read.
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
 * parentage), ordered by the session's storage key, then the row's key, both
 * in byte (code-point) order. Rows strictly after `after`, at most `limit`.
 *
 * A SQL store answers it in one statement joined to the sessions table on the
 * full owner; a store that keeps records in JavaScript walks the owner's
 * sessions. Rows are a superset: the engine checks each against the
 * collection's pattern, the owner's per-row admission and, for an `index`
 * filter, the declared index, after the read.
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
  /**
   * The session's owner and flow, as its record holds them, read in the same
   * statement: what the engine's per-row admission judges, so a page costs no
   * session read of its own.
   */
  session: Pick<SessionRecord, "flowKind" | "flowId" | "userId" | "orgId" | "tenantId">;
  key: string;
  state: JsonObject;
  version: number;
  /**
   * With an `index` filter, on a store with index verbs: whether the row's
   * session has that index built, read in the same statement. The engine
   * builds a session's index the first time a read meets it unbuilt.
   */
  indexBuilt?: boolean;
};

// FIX-401; FIX-141; see FIX-401 spec.
/**
 * Durable sequencer checkpoint store.
 *
 * Latest-only persistence: identity is `(requestId, blockInstanceId)`. Each
 * write overwrites any prior record. The Phase 2 resume runtime
 * reads the latest checkpoint to find the resume point — no enumeration
 * needed since identity is fully scoped.
 *
 * GC is per-instance: each sequencer's terminal state_snapshot triggers a
 * `delete` for its own instance. No `listForRequest` / `pruneBefore` /
 * `stepHistory` — those are explicitly out of scope.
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

/**
 * A single trace event captured by the runtime. Carries the originating
 * request, a monotonically-increasing per-request `sequenceNumber` for
 * cursor-based reads, the wall-clock timestamp, the event type, and the
 * inner debug item.
 */
export type TraceEvent = {
  requestId: string;
  sequenceNumber: number;
  ts: number;
  type: "trace.item.added" | "trace.item.done";
  item: BlockTraceItem | RouterDecisionItem | StateSnapshotItem;
};

// FIX-511.
/**
 * Per-request trace event log. Implementations are responsible for bounded
 * retention — callers should not assume unbounded history.
 *
 * `appendEvent` is logically append-only per request. `flush` lets adapters
 * with batched I/O guarantee durability before a read. `getEvents` supports
 * cursor reads via `fromSequence` (exclusive lower bound). `listRequestIds`
 * returns the request IDs currently retained, in insertion order.
 *
 * TODO: cross-process live tail.
 */
export interface TraceStore {
  appendEvent(requestId: string, event: TraceEvent): Promise<void>;
  flush(requestId: string): Promise<void>;
  getEvents(requestId: string, fromSequence?: number): Promise<TraceEvent[]>;
  listRequestIds(): Promise<string[]>;
}

// FIX-140.
/**
 * Suspension record persistence. Stores suspension metadata
 * created by ctx.suspend() for later resolution via the resume endpoint.
 */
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
   * Delete suspensions in a TERMINAL status (approved | rejected | timed_out |
   * expired) whose `resolvedAt` is non-null and strictly less than `cutoffMs`,
   * up to `limit` rows. Pending suspensions are never touched. Returns the
   * number of rows actually deleted so a sweeper can loop until it observes a
   * partial batch (`deleted < limit`). Idempotent — nothing matching returns 0.
   */
  pruneTerminalBefore(cutoffMs: number, limit: number): Promise<number>;

  // FIX-2770 D3.
  /**
   * One user's pending suspensions that wait on them, in one query that
   * joins each suspension to its request: the request's user and the
   * suspension's both `query.userId`; the request's tenant and organization
   * exactly `query.tenantId` and `query.orgId`, NULL-safe (an unbound
   * principal matches only unbound requests); its flow kind in
   * `query.flowKinds`; status `pending`; `expiresAt` absent or after
   * `query.now`; a reason in `USER_SUSPENSION_REASONS`. A suspension whose
   * request is missing is not returned. Oldest first by
   * `(createdAt, requestId, suspensionId)`, strictly after `query.after`, at most
   * `query.limit`. Each row is built with `projectUserSuspension` from the
   * fields it names, never from a spread record. A SQL store runs this as one
   * statement; nothing is read back and filtered.
   */
  listPendingForUser(query: PendingUserSuspensionQuery): Promise<PendingUserSuspension[]>;
}

// FIX-140.
/**
 * Lease persistence for preventing concurrent resume. Each
 * lease is keyed by requestId; only one active (non-expired) lease per
 * request at a time.
 */
export interface LeaseStore {
  /**
   * Attempt to acquire a lease. Returns the lease on success, null if
   * the request already has an active (non-expired) lease held by
   * another holder.
   */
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

// FIX-2078 D1.
/**
 * Where a wake is kept: one per session, internal entry and resolver identity.
 * `tenantId` is part of the key, so two tenants' sessions under one id never
 * share a wake; so is `resolvedBy`, so writers under two resolvers never
 * share one either, and a wake's resolver never changes while it is kept.
 */
export type WakeKey = {
  readonly tenantId?: string;
  /** The session the wake runs its entry in (the session id, not its storage key). */
  readonly sessionId: string;
  /** The internal entry the wake dispatches in that session. */
  readonly entry: string;
  /**
   * The resolver identity that produced the writer's principal
   * (`Principal.resolvedBy`), which the woken run carries, so it reaches the
   * own-resolver sessions that resolver admits. Absent is a key value of its
   * own: the wake of writers that hold none (and every wake stored before the
   * field), whose run admits no own-resolver session.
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
  /** When the debt is due (epoch ms). */
  readonly dueAt: number;
  /**
   * When the write the wake guards must have landed by (epoch ms): the writer's
   * request lease. A pass that finds nothing owed before this time moves the
   * wake here rather than clearing it.
   */
  readonly landBy: number;
};

// FIX-2078 D1.
/**
 * A wake: a debt's due time the engine keeps, fired by the
 * durability sweeper until a pass in its session clears it. Written before the
 * write that owes, so a crash between the two leaves a wake that pays nothing,
 * never a debt with no wake.
 */
export type WakeRecord = WakeInput & {
  /** Bumped by every {@link WakeStore.owe}, so a pass clears only what it read. */
  readonly version: number;
  readonly createdAt: number;
  readonly updatedAt: number;
};

// FIX-2078 D1.
/**
 * Wake persistence. Optional on the store registry: an adapter
 * written before it still type-checks and loads, and a host whose stores keep
 * no wakes logs once and pays debts on its fast paths only.
 *
 * - {@link owe} writes or coalesces: one wake per key (resolver identity
 *   included), keeping the EARLIER due time and the LATER `landBy`, and
 *   bumping the version.
 * - {@link move} and {@link clear} are conditional on the version a pass read,
 *   so a wake written during the pass survives it. Neither bumps the version.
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
  // FIX-2078 D1.
  /**
   * Debts' due times. Optional: a host checks for it once at
   * start, and without it keeps the fast paths only.
   */
  wakes?: WakeStore;
  // FIX-2426.
  /**
   * The change bus: request and session writes publish a notice
   * on their session's topic, and the session stream wakes on it. Optional
   * on a registry you build yourself; every entry that takes one
   * (`resolveStores`, `runAction`, BullMQ's job processor, `fsdev`) fills an
   * in-memory bus when it has none (`withChangeBus`).
   */
  bus?: ChangeBus;
  // FIX-824.
  /**
   * Where attachment bytes live: the profile's `blobs` slot. `createFlowState`
   * always fills it (on disk when the sessions persist, in memory when they
   * don't). Optional on a registry you build yourself; without it the upload
   * and read routes answer `attachments_not_configured`.
   */
  blobs?: BlobStore;
  /**
   * How much space this registry's storage takes, measured now. Optional: a
   * store that keeps nothing on disk (the in-memory one) or cannot measure
   * leaves it out (so does an SQLite `:memory:` database), and so does any
   * registry built before it existed. Read by the DevTool through the debug
   * route `GET /api/flows/debug/storage`.
   */
  storageSize?: () => Promise<StorageSize>;
};

/**
 * One reading of a store's size, as {@link StoreRegistry.storageSize} gives it.
 * `kind` names the backend (`"sqlite"`, `"filesystem"`, `"postgres"`, or a
 * third-party adapter's own name). `location` says what was measured, for a
 * person to read: a file or folder path, or a database name. Never a
 * credential.
 */
export type StorageSize = {
  kind: string;
  /** Bytes the store's files or tables take. */
  bytes: number;
  location?: string;
};

// FIX-406 6B.
/**
 * Payload delivered to an `onPersistError` observable when a store adapter's
 * background write fails. `store` names the adapter ("request", "traces",
 * "activeRequests"), `id` is the affected record key (typically a requestId),
 * and `error` is the underlying write failure.
 */
export type PersistErrorInfo = {
  store: string;
  id: string;
  error: Error;
};

/**
 * Operator-suppliable hook fired on store persistence failures. Configured via
 * the store factory (e.g. `createFilesystemStores({ onPersistError })`). When
 * unset, adapters still log the failure — the hook is the structured channel
 * for alerting, not a replacement for the safety-net log.
 */
export type PersistErrorHandler = (info: PersistErrorInfo) => void;

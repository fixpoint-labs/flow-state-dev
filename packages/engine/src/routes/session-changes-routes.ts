// FIX-3078.
/**
 * `GET /sessions/:sessionId/changes` — what a session kept since a time, and
 * its unfinished runs, in one short read.
 *
 * A screen that follows a session hears a notice on the session's topic over
 * the client's one push socket (or reads on its timer where there is none),
 * and makes this read. The notice says *that* the session changed; this read
 * says *what*. Nothing is held open, so a page that follows any number of
 * sessions holds no connection per session.
 *
 * ## Items
 *
 * The session's unfinished requests (their items can change without moving
 * the request's update time on most adapters), plus every request updated
 * since the floor, in one read from the newest. A request's finishing write
 * follows its items and moves its update time, so the two reads miss nothing.
 * The floor is `since` less a margin, which covers other servers' clocks and
 * write latency; the client drops a copy it already holds. A request whose
 * items are read by its id after the list found it counts only while the id
 * still holds that request (`isSameRequest`). Items go through the session
 * snapshot's own filter (`snapshotItemsOf`), and only finished ones are sent.
 *
 * ## Runs
 *
 * A run can end with no change to its child's record, so no floor finds it.
 * The caller therefore hands back the ids of the runs the last answer named
 * (`open_runs`), and the read checks those by key, plus the runs whose update
 * time moved since the floor. No request reads more than a page of runs of
 * either kind ({@link SESSION_RUNS_PAGE}):
 *
 * - **The check.** With `open_runs` and a `since`: the runs listed as moved
 *   since the floor (at most a page), and the handed ids by key (at most a
 *   page; an id that is not a child of this session is dropped before its
 *   status is read). The answer is every unfinished run, whole.
 * - **The walk.** With no `open_runs`, more than a page of them, no `since`,
 *   more than a page moved, or more than a page unfinished: the answer is the
 *   first page of the session's runs and a `cursor`. The client follows the
 *   cursor at once, a page per request, until an answer comes without one.
 *   Pages are cut by creation time, newest first, so a run's place never moves
 *   when it is written. Each page starts on the last run the one before ended
 *   on; runs created since shift it later, which the page reads past, and if
 *   it is gone (a run deleted) the walk starts again. So does a cursor older
 *   than {@link SESSION_CHANGES_LIMITS.cursorTtlMs}, one from another session
 *   under the id, and one that can't be read: the answer is page 1 again, and
 *   says so (`restarted`). A cursor is a position, never a grant: every page
 *   is read under the session the caller was checked against.
 *
 * ## Whose session it reads
 *
 * The session the caller was checked against, read under its tenant, owner,
 * organization and flow (`sessionRequestScope`), and runs under its tenant,
 * owner and organization. After the reads, before anything is answered, the
 * session is read again: gone, or another session under the id, it is a 404.
 * So is a `session_created_at` that is not the session's. Refuses as the
 * session snapshot does: 404 for an unknown session, 409 for an unattributed one.
 */
import { SESSION_RUNS_PAGE, type OutputItem, type SessionChanges, type SessionRun } from "@flow-state-dev/core/items";
import type {
  RequestListOptions,
  RequestRecord,
  RequestStatus,
  SessionListOptions,
  SessionRecord,
  StoreRegistry
} from "../stores/types";
import type { FlowRegistry } from "../registry/flow-registry";
import { isSameRequest, isSameSession, tenantMatches, toBareSessionId } from "../stores/scope-keys";
import {
  isCheckedSession,
  jsonResponse,
  loadTenantSession,
  unknownSessionResponse,
  refuseUnattributedRecord,
  snapshotItemsOf
} from "./route-utils";
import {
  parentIdentity,
  readChildSessionLabels,
  resolveActiveDispatchRuns,
  type ParentIdentity
} from "./child-session-routes";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import { sessionRequestScope } from "../context/session-request-scope";

/**
 * The read's clock and bounds. Module-level so a test can shorten them; not
 * exported from the package.
 */
export const SESSION_CHANGES_LIMITS = {
  /** How far each read reaches back before `since`. */
  marginMs: 5_000,
  /** How far a read reaches back when the caller names no `since`. */
  firstReadWindowMs: 60_000,
  /** How long a walk's cursor can be followed after the walk's first page. */
  cursorTtlMs: 60_000
};

/** Requests whose items may change without their update time moving. */
const UNFINISHED_REQUEST_STATUSES: readonly RequestStatus[] = ["in_progress", "suspended"];

/** Rows the first read of requests updated since the floor asks for. */
const RECENT_READ_LIMIT = 20;

/** The longest run id the read takes from `open_runs`; a longer one is not an id. */
const MAX_RUN_ID_LENGTH = 512;

/**
 * The ordered reads the changes read makes, as the list options it sends: one
 * session's requests and one parent's runs, newest updated first. Each
 * adapter's index tests measure these, so they measure exactly what the read
 * asks of the database.
 *
 * @param sessionId The bare session id read.
 * @param session That session's record.
 * @param tenantId The caller's tenant.
 * @param limit Rows to read, newest first.
 */
export const sessionChangesReads = {
  recentRequests: (
    sessionId: string,
    session: SessionRecord,
    tenantId: string | undefined,
    limit: number
  ): RequestListOptions => ({
    ...sessionRequestScope(sessionId, session, tenantId),
    orderBy: "updatedAt",
    limit
  }),
  recentRuns: (
    sessionId: string,
    session: SessionRecord,
    tenantId: string | undefined,
    limit: number
  ): SessionListOptions => ({
    parentage: { parentOf: sessionId },
    orderBy: "updatedAt",
    limit,
    ...parentIdentity(session, tenantId)
  })
};

type SessionChangesRouteContext = {
  registry: FlowRegistry;
  stores: StoreRegistry;
  /** Tenant id from the request header; namespaces the session key. */
  tenantId?: string;
  /**
   * The session the owner check read and admitted the caller to: `null` when
   * it read none, absent when it read nothing (nothing in the app
   * authenticates).
   */
  checkedSession?: SessionRecord | null;
};

/** One read's scope: the session as the read found it, and whose it is. */
type ReadScope = {
  stores: StoreRegistry;
  sessionId: string;
  tenantId: string | undefined;
  session: SessionRecord;
  identity: ParentIdentity;
};

/**
 * Answer a changes read. Query: `since` (an earlier answer's `at`, or the
 * session snapshot's; without it, the last minute), `session_created_at`
 * (an earlier answer's `sessionCreatedAt`: a 404 once the id holds any other
 * session), `item_types` (the snapshot's own type filter), `open_runs` (the
 * ids of the runs the last whole answer named, as a JSON array) and `cursor`.
 */
export async function handleSessionChanges(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "session_changes" }>,
  ctx: SessionChangesRouteContext
): Promise<Response> {
  const startedAt = Date.now();
  const session = await loadTenantSession(ctx.stores.session, route.sessionId, ctx.tenantId);
  const url = new URL(request.url);
  const named = url.searchParams.get("session_created_at");
  // The read must be scoped by the session the owner check admitted the caller
  // to, and, when the caller names one, the session it read before.
  if (
    session === undefined ||
    !isCheckedSession(ctx.checkedSession, session) ||
    (named !== null && named !== "" && Number(named) !== session.createdAt)
  ) {
    return unknownSessionResponse(route.sessionId);
  }
  const unattributed = refuseUnattributedRecord(ctx.registry, session);
  if (unattributed !== undefined) return unattributed;

  const scope: ReadScope = {
    stores: ctx.stores,
    sessionId: route.sessionId,
    tenantId: ctx.tenantId,
    session,
    identity: parentIdentity(session, ctx.tenantId)
  };
  const since = parsePositive(url.searchParams.get("since"));
  const floor =
    since !== undefined ? since - SESSION_CHANGES_LIMITS.marginMs : startedAt - SESSION_CHANGES_LIMITS.firstReadWindowMs;
  const cursorParam = url.searchParams.get("cursor");

  let answer: SessionChanges;
  if (cursorParam !== null) {
    // A cursor read is the walk alone: the items came with the read that started it.
    const runs = await walkRuns(scope, readCursor(cursorParam, session, startedAt), startedAt);
    answer = { at: startedAt, sessionCreatedAt: session.createdAt, items: [], ...runs };
  } else {
    const itemTypesParam = url.searchParams.get("item_types");
    const itemTypes = itemTypesParam
      ? new Set(itemTypesParam.split(",").map((t) => t.trim()).filter(Boolean))
      : undefined;
    const items = await readFinishedItems(scope, floor, itemTypes);
    const handed = readOpenRuns(url.searchParams.get("open_runs"));
    const checked = handed !== undefined && since !== undefined ? await checkRuns(scope, handed, floor) : undefined;
    const runs = checked ?? (await walkRuns(scope, { offset: 0, walkStartedAt: startedAt }, startedAt));
    answer = { at: startedAt, sessionCreatedAt: session.createdAt, items, ...runs };
  }

  // Only while the id still holds the session the read began on: what it
  // found under the id is this caller's only then.
  const current = await loadTenantSession(ctx.stores.session, route.sessionId, ctx.tenantId);
  if (current === undefined || !isSameSession(session, current)) return unknownSessionResponse(route.sessionId);
  return jsonResponse(200, answer);
}

/** A positive number the client handed back, or `undefined` when absent or unusable. */
function parsePositive(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * The run ids the caller hands back, or `undefined` when it handed none or
 * more than a page: then the read walks instead, so a long list never widens
 * a read. Present but empty is a caller that knows there are none.
 */
function readOpenRuns(raw: string | null): string[] | undefined {
  if (raw === null) return undefined;
  // A JSON array of ids: an id may hold any character, a comma included, so no delimiter can frame them.
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return undefined;
  }
  // Anything else is no ids at all: the read walks, which never answers a partial set as whole.
  if (!Array.isArray(parsed) || !parsed.every((id): id is string => typeof id === "string")) return undefined;
  const ids = [...new Set(parsed.filter((id) => id !== "" && id.length <= MAX_RUN_ID_LENGTH))];
  return ids.length > SESSION_RUNS_PAGE ? undefined : ids;
}

/**
 * The finished items to consider: everything the session's unfinished
 * requests hold, plus everything the requests updated since `floor` hold.
 * Each request's items keep their log order; the client orders what it shows.
 */
async function readFinishedItems(
  scope: ReadScope,
  floor: number,
  itemTypes: ReadonlySet<string> | undefined
): Promise<OutputItem[]> {
  const { stores, sessionId, tenantId, session } = scope;
  const records = new Map<string, RequestRecord>();
  const requestScope = sessionRequestScope(sessionId, session, tenantId);

  const unfinished = await stores.request.list({
    ...requestScope,
    status: UNFINISHED_REQUEST_STATUSES,
    orderBy: "none",
    withItems: true
  });
  for (const record of unfinished) records.set(record.id, record);

  await forEachUpdatedSince(
    floor,
    (limit) => stores.request.list(sessionChangesReads.recentRequests(sessionId, session, tenantId, limit)),
    async (record) => {
      if (records.has(record.id)) return;
      // Adapters that keep items apart from the record leave them off a list
      // read without `withItems`; read the few updated since the floor whole.
      // By id alone, so only while the id still holds the request the list
      // found under this session's scope.
      const whole = record.items !== undefined ? record : await stores.request.get(record.id);
      if (whole !== undefined && isSameRequest(record, whole)) records.set(whole.id, whole);
    }
  );

  const found: OutputItem[] = [];
  for (const record of records.values()) {
    for (const item of snapshotItemsOf(record.items, itemTypes)) {
      if (item.status === "in_progress") continue;
      // The record is the authority on whose item it is: copies of one id
      // under two requests are told apart by it.
      found.push(item.requestId === record.id ? item : { ...item, requestId: record.id });
    }
  }
  return found;
}

/**
 * Visit every row updated since `floor`, newest first, from one read that
 * starts at the newest and doubles its limit while every row is newer than
 * the floor. Never pages at an offset: an update time changes while a scan
 * runs, and a row shifted across a page boundary would never be visited.
 */
async function forEachUpdatedSince<T extends { updatedAt: number }>(
  floor: number,
  read: (limit: number) => Promise<T[]>,
  visit: (entry: T) => Promise<void>
): Promise<void> {
  for (let limit = RECENT_READ_LIMIT; ; limit *= 2) {
    const entries = await read(limit);
    const oldest = entries[entries.length - 1];
    if (entries.length === limit && oldest !== undefined && oldest.updatedAt >= floor) continue;
    for (const entry of entries) {
      if (entry.updatedAt < floor) return;
      await visit(entry);
    }
    return;
  }
}

/** The runs part of an answer. */
type RunsAnswer = Pick<SessionChanges, "runs" | "cursor" | "restarted">;

/**
 * The check: the runs that moved since `floor` (one page) and the handed ids
 * by key (at most a page). `undefined` when the answer would not fit a page,
 * and the caller walks instead.
 */
async function checkRuns(scope: ReadScope, handed: readonly string[], floor: number): Promise<RunsAnswer | undefined> {
  const { stores, sessionId, session, tenantId, identity } = scope;
  const listed = await stores.session.list(sessionChangesReads.recentRuns(sessionId, session, tenantId, SESSION_RUNS_PAGE + 1));
  const moved = listed.filter((child) => child.updatedAt >= floor);
  // More moved than a page: more may have, past the read. Walk.
  if (moved.length > SESSION_RUNS_PAGE) return undefined;

  const children = new Map<string, SessionRecord>();
  for (const child of moved) children.set(toBareSessionId(child.id, tenantId), child);
  for (const id of handed) {
    if (children.has(id)) continue;
    const child = await loadTenantSession(stores.session, id, tenantId);
    // Gone, or not a child of this session under this owner: not one of its
    // runs, and its status is never read.
    if (child === undefined || !isRunOf(child, sessionId, identity)) continue;
    children.set(id, child);
  }

  const ids = [...children.keys()];
  const active = await resolveActiveDispatchRuns(stores.request, ids, identity);
  if (active.size > SESSION_RUNS_PAGE) return undefined;
  const runs = ids.filter((id) => active.has(id)).map((id) => toSessionRun(children.get(id)!, id, sessionId));
  return { runs: newestFirst(runs) };
}

/** Whether `child` (read in the caller's tenant) is a run under `sessionId`, held by the session's owner. */
function isRunOf(child: SessionRecord, sessionId: string, identity: ParentIdentity): boolean {
  return (
    child.parentSessionId === sessionId &&
    child.userId === identity.userId &&
    // The same NULL-safe match a tenant takes: absent and `undefined` are one.
    tenantMatches(child.orgId, identity.orgId)
  );
}

/** Where a walk is: how far into the session's runs, newest created first, and the run the last page ended on. */
type WalkPosition = {
  offset: number;
  /** The bare id of the last run the previous page read; absent on page 1. */
  lastId?: string;
  /** When the walk's first page was read: its cursor expires a while after. */
  walkStartedAt: number;
};

/** The cursor's text: a position and the session it walks. Not a grant: every page is read under the checked session. */
function writeCursor(position: WalkPosition, session: SessionRecord): string {
  // `.` frames the fields, and an id may hold one, which `encodeURIComponent` leaves as it is.
  const lastId = encodeURIComponent(position.lastId ?? "").replace(/\./g, "%2E");
  return [position.offset, position.walkStartedAt, session.createdAt, lastId].join(".");
}

/**
 * The position a cursor names, or `null` when it can't be followed: unreadable,
 * from another session under the id, or past its time. The walk then starts again.
 */
function readCursor(raw: string, session: SessionRecord, now: number): WalkPosition | null {
  const [offset, walkStartedAt, createdAt, lastId, ...rest] = raw.split(".");
  if (rest.length > 0 || offset === undefined || walkStartedAt === undefined || createdAt === undefined || lastId === undefined) {
    return null;
  }
  const position: WalkPosition = { offset: Number(offset), walkStartedAt: Number(walkStartedAt) };
  if (!Number.isSafeInteger(position.offset) || position.offset < 0) return null;
  if (!Number.isFinite(position.walkStartedAt) || Number(createdAt) !== session.createdAt) return null;
  if (now - position.walkStartedAt > SESSION_CHANGES_LIMITS.cursorTtlMs) return null;
  let id: string;
  try {
    id = decodeURIComponent(lastId);
  } catch {
    return null;
  }
  // Page 1 names no run to start after; every later page names one.
  if ((position.offset === 0) !== (id === "")) return null;
  return id === "" ? position : { ...position, lastId: id };
}

/**
 * One page of the walk: at most a page of runs, plus the run the last page
 * ended on and one past the page, to tell whether there are more. `null`
 * starts the walk again with page 1, and the answer says so.
 */
async function walkRuns(scope: ReadScope, cursor: WalkPosition | null, now: number): Promise<RunsAnswer> {
  const { stores, sessionId, session, tenantId, identity } = scope;
  const from: WalkPosition = cursor ?? { offset: 0, walkStartedAt: now };
  const restarted: Pick<RunsAnswer, "restarted"> = cursor === null ? { restarted: true } : {};
  const overlap = from.lastId === undefined ? 0 : 1;
  const limit = SESSION_RUNS_PAGE + overlap + 1;
  const children = await stores.session.list({
    parentage: { parentOf: sessionId },
    orderBy: "createdAt",
    offset: from.offset - overlap,
    limit,
    ...identity
  });
  let start = 0;
  if (from.lastId !== undefined) {
    // Runs created since the last page land in front and shift it later; a
    // run deleted in front shifts it earlier, out of reach. Then the walk
    // starts again, on the next request: this one has read its page.
    const at = children.findIndex((child) => toBareSessionId(child.id, tenantId) === from.lastId);
    if (at === -1) return { runs: [], cursor: writeCursor({ offset: 0, walkStartedAt: now }, session), restarted: true };
    start = at + 1;
  }
  const page = children.slice(start, start + SESSION_RUNS_PAGE);
  const ids = page.map((child) => toBareSessionId(child.id, tenantId));
  const active = await resolveActiveDispatchRuns(stores.request, ids, identity);
  const runs = page.flatMap((child, index) => (active.has(ids[index]!) ? [toSessionRun(child, ids[index]!, sessionId)] : []));
  // The end is only where the read itself came back short. Runs started since the last page push the run it
  // ended on deeper into the read, leaving less than a page after it: more can follow, past the read.
  if (children.length < limit && children.length === start + page.length) return { runs: newestFirst(runs), ...restarted };
  const last = ids[ids.length - 1] ?? from.lastId;
  if (last === undefined) return { runs: newestFirst(runs), ...restarted };
  const next: WalkPosition = { offset: from.offset - overlap + start + page.length, lastId: last, walkStartedAt: from.walkStartedAt };
  return { runs: newestFirst(runs), cursor: writeCursor(next, session), ...restarted };
}

/** Runs newest first, as every answer lists them. */
function newestFirst(runs: SessionRun[]): SessionRun[] {
  return runs.sort((a, b) => b.createdAt - a.createdAt);
}

/** One unfinished run as an answer names it: a background-work row, less its status. */
function toSessionRun(child: SessionRecord, id: string, parentSessionId: string): SessionRun {
  return {
    id,
    parentSessionId,
    createdAt: child.createdAt,
    updatedAt: child.updatedAt,
    ...(child.flowId != null ? { flowId: child.flowId } : {}),
    ...readChildSessionLabels(child)
  };
}

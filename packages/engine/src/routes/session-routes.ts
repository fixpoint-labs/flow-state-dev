/**
 * Session CRUD route handlers: create, get, list, delete.
 */
import { isWriteSessionId, ReservedSessionIdError } from "../resources/default-write-flow";
import { isScheduleSessionId, ScheduleSessionIdError } from "../transports/scheduled/schedule-session-id";
import { isInternalSessionId, InternalSessionIdError } from "../execution/internal-session-id";
import type { JsonObject, RequestStatus } from "@flow-state-dev/core/types";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { isTraceObservabilityEnabled } from "@flow-state-dev/core/internal";
import type { FlowRegistry } from "../registry/flow-registry";
import type {
  RequestRecord,
  SessionParentage,
  SessionRecord,
  StoreRegistry,
  SuspensionStore
} from "../stores/types";
import type { DurabilityProvider } from "../durability/types";
import type { SessionRecordSeed } from "../context/session-birth";
import type { ResolvedPrincipal } from "../transports/types";
import { generateId } from "../utils/generate-id";
import { casMaxRetries, waitForCASRetry } from "../stores/cas";
import { birthSession, SessionCreateRefusedError } from "../context/session-birth";
import { mapLimit } from "@flow-state-dev/core/helpers";
import { resolveRecordOwner } from "../context/record-owner";
import { pinRejectsCaller, unknownFlowMessage } from "../context/instance-pin";
import { readonlyStateFilter } from "../context/readonly-state-filter";
import {
  asObject,
  asStringArray,
  emptyResponse,
  getBooleanFlag,
  getPositiveInteger,
  getString,
  isCheckedSession,
  jsonResponse,
  loadCheckedSession,
  loadTenantSession,
  unknownSessionResponse,
  parseJsonBody,
  projectRequestResult,
  type ProjectedRequestResult,
  refuseUnattributedRecord,
  sessionCreateRefusedResponse,
  snapshotItemsOf
} from "./route-utils";
import {
  isSameSession,
  resolveSessionStorageKey,
  toBareSessionId
} from "../stores/scope-keys";
import { sessionRequestScope } from "../context/session-request-scope";
import { toClientSession } from "./client-session";
import { sessionBlobOwner } from "../blobs/attachments";
import { resourceContentWriter } from "../resources/resource-content";
import { resourceStorageKeys } from "../resources/storage-keys";
import { publishSessionResourcesGone } from "../bus/publish-writes";
import { latestRequestStatus } from "./session-request-status";
import { isRequestPublicReentryAllowed } from "./public-reentry";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import {
  flowAuthenticates,
  admitSession,
  type InstanceCallerResolver
} from "./instance-caller";

/** How many sessions' status reads `include=status` runs at once. */
const STATUS_READS_IN_FLIGHT = 8;

type SessionRouteContext = {
  registry: FlowRegistry;
  stores: StoreRegistry;
  // FIX-682.
  /**
   * Tenant id from the request header. Namespaces every session
   * storage key so a route resolves only the calling tenant's session.
   * Undefined for single-tenant requests.
   */
  tenantId?: string;
  /**
   * The authenticated caller, when route-level authentication is active
   * (see `route-auth.ts`). Undefined for an app on the framework default
   * resolver, where these routes behave exactly as they always have.
   */
  principal?: ResolvedPrincipal;
  /**
   * For an anonymous cross-flow listing in a mixed app: the flow instance ids
   * whose sessions may be listed without a principal. Undefined means
   * unrestricted. See `route-auth.ts`.
   */
  anonymousFlowIds?: Set<string>;
  /**
   * The session the owner check read and admitted the caller to, for a route
   * that acts under its own read of it (`RouteAuthResult.session`).
   */
  checkedSession?: SessionRecord | null;
  /** The host's `publicReentrySources`: which requests the session's listing marks `retryable`. */
  publicReentrySources?: readonly string[];
};

// FIX-1440.
/**
 * The one include this listing accepts, spelled for callers rather than for
 * the store.
 *
 * `parentage` is a storage concept with three modes; a caller has one question
 * — *do I also want the sessions a dispatcher ran work in?* — so that is what
 * the wire asks. Keeping the two apart is what lets the store grow a fourth
 * mode without teaching it to every client.
 */
const DISPATCH_RUNS_INCLUDE = "dispatch-runs";

/** The include that adds each row's latest request status. */
const STATUS_INCLUDE = "status";

// FIX-1009.
/**
 * Map the `include` query parameter onto a store parentage.
 *
 * `undefined` — no include — leaves the option **off**, so the listing narrows
 * to top-level sessions exactly as it always has. That is the rule, not an
 * implementation detail: a caller that did not ask gets today's result set,
 * unchanged (and `SessionListOptions.parentage`).
 *
 * An unrecognised token is a **400 naming what is accepted**, never a silent
 * ignore: a caller that misspells the include would otherwise be told nothing
 * and conclude the flow has no dispatch runs.
 */
function resolveSessionInclude(
  raw: string | null
): { parentage?: SessionParentage; status?: true } | { error: string } {
  if (raw === null) return {};
  const tokens = raw
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  const unknown = tokens.filter((token) => token !== DISPATCH_RUNS_INCLUDE && token !== STATUS_INCLUDE);
  if (unknown.length > 0) {
    return {
      error: `include accepts "${DISPATCH_RUNS_INCLUDE}" and "${STATUS_INCLUDE}"; received ${unknown
        .map((token) => `"${token}"`)
        .join(", ")}`
    };
  }
  return {
    ...(tokens.includes(DISPATCH_RUNS_INCLUDE) ? { parentage: "all" as const } : {}),
    ...(tokens.includes(STATUS_INCLUDE) ? { status: true as const } : {})
  };
}

/** What the session listing needs beyond an addressed route's context. */
type ListingRouteContext = SessionRouteContext & {
  /**
   * The host's durability provider, where a run's stops are written. The
   * status include reads a stopped row's stops through it, so a host with its
   * own suspension storage is read where it writes.
   */
  durabilityProvider?: DurabilityProvider;
  /**
   * The caller as each instance's own doors resolve it. A row owned by an
   * instance with a resolver of its own is judged by that resolver, not by
   * `principal` or `anonymousFlowIds` (see `instance-caller.ts`).
   */
  callerFor: InstanceCallerResolver;
};

/**
 * Whether an instance with a resolver of its own resolves this caller as
 * someone other than `principal`. When one does, a store query scoped to
 * `principal` would leave out the rows that instance shows them.
 */
async function ownResolverNamesAnotherCaller(
  ctx: ListingRouteContext,
  principal: ResolvedPrincipal
): Promise<boolean> {
  for (const flow of ctx.registry.list()) {
    if (!flowAuthenticates(flow)) continue;
    const caller = await ctx.callerFor(flow);
    if (caller === undefined) continue;
    if (caller.userId !== principal.userId || caller.orgId !== principal.orgId) return true;
  }
  return false;
}

/** The query parameters that filter the listing by session state. */
const STATE_FILTER_PREFIX = "state.";

/**
 * Read `?state.<field>=<value>` off a listing request.
 *
 * Only a flow's readonly state fields are filterable: they are set when a
 * session is created and never change, so a filter on one names sessions by
 * something a run can't move. The flow is the one `flowId` or `flowKind`
 * names; a state filter without one, or on any other field, is refused with
 * a 400 rather than ignored, which would answer with the unfiltered list.
 */
function resolveStateFilter(
  url: URL,
  registry: FlowRegistry
): { state?: Record<string, string> } | { error: string } {
  const entries = [...url.searchParams.entries()].filter(([name]) => name.startsWith(STATE_FILTER_PREFIX));
  if (entries.length === 0) return {};
  const address = getString(url.searchParams.get("flowId")) ?? getString(url.searchParams.get("flowKind"));
  // The one guard a view's `sessions.list` calls too (FIX-2725).
  return readonlyStateFilter(
    address === undefined ? undefined : registry.get(address),
    Object.fromEntries(entries.map(([name, value]) => [name.slice(STATE_FILTER_PREFIX.length), value]))
  );
}

export async function handleListSessions(
  request: Request,
  _route: Extract<ParsedFlowRoute, { kind: "list_sessions" }>,
  ctx: ListingRouteContext
): Promise<Response> {
  const url = new URL(request.url);
  const include = resolveSessionInclude(url.searchParams.get("include"));
  if ("error" in include) return jsonResponse(400, include);
  const principal = ctx.principal;
  // The principal the store query is scoped to. When an instance with its own
  // resolver names this caller as somebody else, one query cannot be scoped to
  // both, so it runs unscoped and each row is judged below instead. A page can
  // then come back shorter than `limit`, as the anonymous listing's can.
  const scope =
    principal !== undefined && !(await ownResolverNamesAnotherCaller(ctx, principal))
      ? principal
      : undefined;
  const stateFilter = resolveStateFilter(url, ctx.registry);
  if ("error" in stateFilter) return jsonResponse(400, { error: stateFilter.error });
  const sessions = await ctx.stores.session.list({
    flowKind: getString(url.searchParams.get("flowKind")),
    // Exact owner: one instance of a collection flow. A record with no owner
    // recorded never matches, so an ownerless legacy row cannot leak in.
    flowId: getString(url.searchParams.get("flowId")),
    // An authenticated caller sees only their own sessions — the `userId`
    // query param is a convenience filter, never a way to widen the result
    // set past the principal. Without a principal (framework default
    // resolver) the param is the only filter there is, unchanged.
    userId: scope?.userId ?? getString(url.searchParams.get("userId")),
    // The same rule on the organization axis (BR-9, FIX-1442), and for the
    // same reason: one person in two organizations must not see one
    // organization's rows while acting for the other. There is deliberately no
    // `orgId` query fallback — unlike `userId`, an organization is never a
    // caller's to name, so a query param here could only ever widen.
    //
    // The key is spread in rather than always present: the store reads
    // "`orgId` in options" as the filter being ACTIVE, so passing an explicit
    // `undefined` would filter the listing down to rows that have no
    // organization — the exact legacy rows BR-14 withholds.
    ...(scope?.orgId === undefined ? {} : { orgId: scope.orgId }),
    // Always pass the tenant (present, possibly undefined) so listing isolates
    // to the calling tenant's sessions (FIX-682).
    tenantId: ctx.tenantId,
    // Spread rather than always present, so a listing without the include is
    // byte-identical to the one this route has always issued. The store reads
    // an absent `parentage` as `"top-level"`, which is the narrowing FIX-1009
    // put there on purpose; the include is the only way past it, and it widens
    // parentage alone — never owner, tenant or organization.
    ...(include.parentage === undefined ? {} : { parentage: include.parentage }),
    // Exact match on the flow's readonly state fields (`?state.<field>=`),
    // taken as sent, never trimmed. A narrowing only: owner, organization and
    // tenant are scoped above whatever it says.
    ...(stateFilter.state === undefined ? {} : { state: stateFilter.state }),
    limit: getPositiveInteger(url.searchParams.get("limit")),
    offset: getPositiveInteger(url.searchParams.get("offset"))
  });

  // Anonymous cross-flow listing in a mixed app: withhold rows whose owner is
  // not an open instance (a row of an instance with its own resolver is judged
  // by that resolver below, not here). Filtered after the query, so a page can come back
  // shorter than `limit` — the alternative is one query per allowed kind, which
  // is not worth it for a path that only exists when a host-level
  // `resolvePrincipal` is absent.
  // Judged per row under its OWNER, not its kind, so an open peer of an
  // authenticated instance does not make that instance's sessions visible.
  const allowed = ctx.anonymousFlowIds;
  const flowVisible = (s: SessionRecord): boolean => {
    if (principal !== undefined) {
      // Scoped by the query, unless it had to run unscoped.
      return scope !== undefined || (s.userId === principal.userId && s.orgId === principal.orgId);
    }
    if (allowed === undefined) return true;
    const owner = resolveRecordOwner(ctx.registry, s);
    return owner.ok && allowed.has(owner.flow.id);
  };

  // Records stored before organizations were required are withheld (BR-14),
  // on EVERY path to this listing and not only the authenticated one.
  //
  // The `orgId` filter above runs only when there is a principal to take an
  // organization from, so an anonymous listing reached it with no attribution
  // filter at all — and handed out exactly the rows `handleGetSession` answers
  // with `409 migration-required`. A refusal the listing beside it routes
  // around is not a refusal.
  // `isOrgAttributed`, not a presence check: an unattributed row reads as
  // `orgId?: string | null`, so a presence check withholds the rows that
  // stored nothing and hands out the ones that stored `null` — which is what
  // such a row usually holds. Same predicate the addressed routes refuse on,
  // so the two cannot disagree.
  //
  // `allowed !== undefined` means nothing authenticated this caller, and such
  // an app's identity is the framework default (D3). A row stamped with some
  // OTHER organization predates the upgrade and is refused by the addressed
  // read, so it is withheld here for the same reason (BR-10) — the store query
  // above could not scope it, because there was no principal to scope it by.
  // `admitSession` refuses the unattributed rows itself, before this rule is asked.
  const hostRuleAdmits = (s: SessionRecord): boolean =>
    flowVisible(s) &&
    (allowed === undefined || s.orgId === DEFAULT_ORG_ID);

  // Everything above is the host-level rule. A row owned by an instance with a
  // resolver of its own is judged on that resolver's word instead, the one its
  // session and action doors take: in a mixed app `allowed` would withhold it
  // from everyone, and with a host resolver `principal` may not be who that
  // instance says the caller is.
  //
  // The store query is tenant-scoped on every path, scoped or not. The check
  // is repeated per row so neither verdict can admit a row from another tenant
  // (FIX-682) if that ever stops being true. A write session is never shown
  // (FIX-2624). The one admission a view's session reads take too (FIX-2725).
  const admission = { registry: ctx.registry, callerFor: ctx.callerFor, tenantId: ctx.tenantId, hostRule: hostRuleAdmits };
  const visible: SessionRecord[] = [];
  for (const s of sessions) {
    if (await admitSession(admission, s)) visible.push(s);
  }

  // Each visible row's latest request status, only when asked:
  // read on the server, under each session's own request scope, so a list
  // shows which session needs its user without a read per row from the
  // browser. A few sessions at a time, so a long listing costs
  // time rather than a burst of store reads.
  const provider = ctx.durabilityProvider;
  const listSuspended: SuspensionStore["list"] =
    provider !== undefined ? (filter) => provider.listSuspended(filter) : (filter) => ctx.stores.suspensions.list(filter);
  const statuses =
    include.status === true
      ? await mapLimit(visible, STATUS_READS_IN_FLIGHT, (s) =>
          latestRequestStatus(
            { request: ctx.stores.request, listSuspended },
            toBareSessionId(s.id, ctx.tenantId),
            s,
            ctx.tenantId
          )
        )
      : undefined;

  return jsonResponse(200, {
    // Surface bare session ids — the stored `id` is the namespaced storage key —
    // and only the state each row's flow exposes (FIX-1588).
    sessions: visible.map((s, index) => {
      const row = toClientSession(ctx.registry, s, toBareSessionId(s.id, ctx.tenantId));
      const latest = statuses?.[index];
      if (latest === undefined) return row;
      return {
        ...row,
        requestStatus: latest.status,
        ...(latest.waitsForUser === undefined ? {} : { requestWaitsForUser: latest.waitsForUser })
      };
    })
  });
}

export async function handleGetSession(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_session" }>,
  ctx: SessionRouteContext
): Promise<Response> {
  const session = await loadCheckedSession(
    ctx.stores.session,
    route.sessionId,
    ctx.tenantId,
    ctx.checkedSession
  );
  if (session === undefined) {
    return unknownSessionResponse(route.sessionId);
  }
  const unattributed = refuseUnattributedRecord(ctx.registry, session);
  if (unattributed !== undefined) return unattributed;

  return jsonResponse(200, {
    // The bare session id, not the namespaced storage key (FIX-682), and only
    // the state the flow exposes (FIX-1588).
    session: toClientSession(ctx.registry, session, route.sessionId)
  });
}

export async function handleCreateSession(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "create_session" }>,
  ctx: SessionRouteContext
): Promise<Response> {
  const flow = ctx.registry.get(route.flowKind);
  if (flow === undefined) {
    return jsonResponse(404, {
      error: `Unknown flow "${route.flowKind}"`
    });
  }

  const body = await parseJsonBody(request);
  // Ownership comes from the resolved principal when one exists — never from
  // `body.userId`, which the caller writes. The same rule the action path
  // applies to `orgId` (BP-031): a verified identity is not displaceable by a
  // request field. Apps on the framework default resolver have no principal,
  // and `body.userId` remains the identity, as it is for their actions.
  const userId = ctx.principal?.userId ?? getString(body.userId);
  if (userId === undefined) {
    return jsonResponse(400, {
      error: "Session creation requires non-empty userId"
    });
  }

  // The instance's owner pin, before any session is written. `body.userId` is
  // not an owner: only the resolved principal counts, and a missing one fails
  // a user-pinned instance closed. A mismatch is the same 404 an unknown
  // address gets, so nothing is written and the address cannot be probed.
  const pin = flow.ownerPin;
  if (
    pinRejectsCaller(pin, {
      userId: ctx.principal?.userId ?? "",
      orgId: ctx.principal?.orgId ?? DEFAULT_ORG_ID,
    })
  ) {
    return jsonResponse(404, { error: unknownFlowMessage(route.flowKind) });
  }

  const now = Date.now();
  const sessionId = getString(body.sessionId) ?? generateId("sess");
  // FIX-2624: a write session is the server's; one a client made first would
  // lock its writer out of the resource.
  if (isWriteSessionId(sessionId)) {
    return jsonResponse(400, { error: "reserved-session-id", message: new ReservedSessionIdError(sessionId).message });
  }
  // FIX-2886: a schedule session is the scheduled dispatch's to create; one a
  // client made first would refuse every fire of the schedule.
  if (isScheduleSessionId(sessionId)) {
    return jsonResponse(400, { error: "reserved-session-id", message: new ScheduleSessionIdError(sessionId).message });
  }
  // An internal session is the server's own run's to create; one a client
  // made first would refuse that run as a stranger to its session.
  if (isInternalSessionId(sessionId)) {
    return jsonResponse(400, { error: "reserved-session-id", message: new InternalSessionIdError(sessionId).message });
  }
  const sessionKey = resolveSessionStorageKey(sessionId, ctx.tenantId);

  // Pre-apply the session state schema's defaults (`z.string().default("...")`,
  // `z.record(...).default({})`, etc.) so a brand-new session's `state`
  // contains every declared key with its initial value. Without this the
  // initial state is `{}`, which causes two downstream bugs:
  //  1. `expose`-projected `clientData[scope]` keys are `undefined`, which
  //     JSON.stringify drops on the wire — clients receive no key at all,
  //     so `mergeStateChangeIntoSnapshot`'s `hasOwn(prev, field)` guard
  //     bails on every mid-stream `state_change` for those keys until the
  //     terminal-status snapshot refresh.
  //  2. Block code that reads `ctx.session.state.foo` before any patch
  //     would observe `undefined` rather than the schema's default.
  // Caller-supplied `body.state` overrides the defaults. The birth parses it;
  // on a flow that binds its sessions it refuses one the schema refuses, and
  // any other flow keeps it as sent.
  const callerState = asObject(body.state);

  const orgId = ctx.principal?.orgId ?? DEFAULT_ORG_ID;
  const build = (): SessionRecordSeed => ({
    // `id` is the tenant-namespaced storage key (FIX-682), consistent with the
    // session record created in `createExecutionContext`. The response surfaces
    // the bare id below.
    id: sessionKey,
    flowKind: flow.kind,
    // The owner: the instance this route was addressed to. Every later action,
    // re-entry and read on this session is admitted against it.
    flowId: flow.id,
    userId,
    // The organization this session is bound to for the rest of its life —
    // and the one every later read, action and dispatched child is checked
    // against (FIX-1442). `body.orgId` is deliberately not consulted, at all:
    // it is caller-written, and a value taken from here would become a binding
    // the runtime afterwards treats as verified (BP-031).
    //
    // No principal means no flow governing this route authenticates anybody,
    // which is the same condition that puts the whole app on `DEFAULT_ORG_ID` —
    // so that is what the session binds to, rather than binding to nothing and
    // becoming a record the reads then have to refuse.
    orgId,
    tenantId: ctx.tenantId,
    title: getString(body.title),
    description: getString(body.description),
    tags: asStringArray(body.tags),
    metadata: asObject(body.metadata),
    // `lineageId` is minted per record by the birth. Recreating a deleted id
    // therefore yields a NEW lineage, which is what makes a surviving
    // descendant of the old one keep its own address with nothing conjoined
    // in to keep them apart (FIX-1068).
    version: 0,
    createdAt: now,
    updatedAt: now,
    journal: []
  });

  // Through the one birth function every new session record takes: it checks
  // the create, reclaims the id's resource-state tombstones (FIX-1258) and
  // writes create-if-absent. This route keeps one choice of its own: an id
  // that already exists, or that another create took first, answers 409
  // rather than adopting — it owes the caller that answer.
  let outcome: Awaited<ReturnType<typeof birthSession>>;
  try {
    outcome = await birthSession(
      ctx.stores,
      sessionKey,
      {
        flow,
        sessionId,
        principal: { userId, orgId, ...(ctx.tenantId !== undefined ? { tenantId: ctx.tenantId } : {}) },
        ...(callerState !== undefined ? { state: callerState } : {}),
        fromCaller: true,
        via: "create"
      },
      build
    );
  } catch (error) {
    if (error instanceof SessionCreateRefusedError) return sessionCreateRefusedResponse(error);
    throw error;
  }
  if (!outcome.born) {
    return jsonResponse(409, {
      error: `Session "${sessionId}" already exists`
    });
  }

  return jsonResponse(201, {
    session: toClientSession(ctx.registry, outcome.record, sessionId)
  });
}

export async function handleDeleteSession(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "delete_session" }>,
  ctx: SessionRouteContext
): Promise<Response> {
  const sessionKey = resolveSessionStorageKey(route.sessionId, ctx.tenantId);
  const existing = await loadCheckedSession(
    ctx.stores.session,
    route.sessionId,
    ctx.tenantId,
    ctx.checkedSession
  );
  if (existing === undefined) {
    return unknownSessionResponse(route.sessionId);
  }
  const unattributed = refuseUnattributedRecord(ctx.registry, existing);
  if (unattributed !== undefined) return unattributed;

  // Delete per-resource content and state first — if either fails, the session
  // record still exists and the operation can be retried. The reverse (orphaned
  // content/state) is a leak. All keyed by the namespaced session key (FIX-682).
  // The files its resources hold go first, while its rows still name them (FIX-367).
  const entries = ctx.stores.blobs === undefined ? {} : await ctx.stores.resourceState.getAll("session", sessionKey);
  // A single resource may have no row, so the flow's own keys are named too.
  const declared = Object.values(resourceStorageKeys(ctx.registry.get(existing.flowId ?? existing.flowKind)?.resources));
  await resourceContentWriter(ctx.stores).deleteSession(sessionKey, existing.incarnationToken, [...Object.keys(entries), ...declared]);
  await Promise.all([
    ctx.stores.resourceState.deleteAll("session", sessionKey),
    // Its attachments go with it (FIX-824).
    ctx.stores.blobs?.deleteOwner(sessionBlobOwner(sessionKey))
  ]);
  // Its entries are gone from every read across its owner's sessions now,
  // whether or not the record's delete below succeeds.
  if (ctx.stores.bus !== undefined) {
    publishSessionResourcesGone(ctx.stores.bus, {
      id: route.sessionId,
      userId: existing.userId ?? undefined,
      orgId: existing.orgId ?? undefined,
      tenantId: existing.tenantId ?? undefined,
      flowId: existing.flowId ?? existing.flowKind
    });
  }
  await ctx.stores.session.delete(sessionKey);
  return emptyResponse(204);
}

export async function handlePatchSessionMetadata(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "patch_session_metadata" }>,
  ctx: SessionRouteContext
): Promise<Response> {
  const session = await loadTenantSession(
    ctx.stores.session,
    route.sessionId,
    ctx.tenantId
  );
  // The owner check read the session too, and the edit is written over this
  // copy, so this copy must be the session the caller was admitted to.
  if (session === undefined || !isCheckedSession(ctx.checkedSession, session)) {
    return unknownSessionResponse(route.sessionId);
  }
  const unattributed = refuseUnattributedRecord(ctx.registry, session);
  if (unattributed !== undefined) return unattributed;

  const body = await parseJsonBody(request);

  // Written only over the version just read, and one past it. A write that
  // lands in between (a run starting on the session, another edit) is kept:
  // the edit is read again and applied over it. And a writer still holding
  // the older copy conflicts rather than putting it back over the edit.
  let current = session;
  const maxAttempts = 1 + casMaxRetries();
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (attempt > 0) {
      await waitForCASRetry(attempt);
      const reread = await loadTenantSession(ctx.stores.session, route.sessionId, ctx.tenantId);
      // The edit was checked against the session read first. One deleted and
      // created again under the id since is another session, maybe another
      // person's, and the edit is not its to receive.
      if (reread === undefined || !isSameSession(session, reread)) {
        return unknownSessionResponse(route.sessionId);
      }
      current = reread;
    }

    const updated: SessionRecord = {
      ...current,
      ...(body.title !== undefined ? { title: getString(body.title) } : {}),
      ...(body.description !== undefined ? { description: getString(body.description) } : {}),
      ...(body.tags !== undefined ? { tags: asStringArray(body.tags) } : {}),
      ...(body.metadata !== undefined
        ? { metadata: { ...current.metadata, ...asObject(body.metadata) } }
        : {}),
      version: current.version + 1,
      updatedAt: Date.now()
    };

    const written = await ctx.stores.session.set(updated.id, updated, current.version);
    if (written.ok) {
      return jsonResponse(200, {
        // Surface the bare session id, not the namespaced storage key (FIX-682),
        // and only the state the flow exposes (FIX-1588).
        session: toClientSession(ctx.registry, updated, route.sessionId)
      });
    }
  }

  return jsonResponse(409, {
    error: `Session "${route.sessionId}" kept changing while its metadata was written; try again`
  });
}

export async function handleListSessionRequests(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "list_session_requests" }>,
  ctx: SessionRouteContext
): Promise<Response> {
  const session = await loadCheckedSession(
    ctx.stores.session,
    route.sessionId,
    ctx.tenantId,
    ctx.checkedSession
  );
  if (session === undefined) {
    return unknownSessionResponse(route.sessionId);
  }
  const unattributed = refuseUnattributedRecord(ctx.registry, session);
  if (unattributed !== undefined) return unattributed;

  const url = new URL(request.url);
  // Summary listing omits full item logs by default (FIX-685). Inspection
  // surfaces (the DevTool) opt in with `include_items=true` to back-fill the
  // item tree for requests that completed before the view was opened (FIX-733).
  const includeItems = getBooleanFlag(url.searchParams.get("include_items"));
  // The action's output is left out the same way (FIX-1661): every entry says
  // whether it failed and whether it answered, and a caller that reads the
  // answers (the DevTool's row poll) asks for them.
  const includeResultOutput = getBooleanFlag(url.searchParams.get("include_result_output"));
  const requests = await ctx.stores.request.list({
    // The session's request scope, read from the loaded record, never the
    // caller (BP-031): tenant, owner, organization and flow. See
    // `sessionRequestScope`.
    ...sessionRequestScope(route.sessionId, session, ctx.tenantId),
    status: getString(url.searchParams.get("status")) as
      | RequestStatus
      | undefined,
    limit: getPositiveInteger(url.searchParams.get("limit")),
    offset: getPositiveInteger(url.searchParams.get("offset")),
    withItems: includeItems
  });

  // The item logs are the client's view unless trace observability is on: the
  // DevTool's cold open reads the hidden and trace items through here.
  const clientView = includeItems && !isTraceObservabilityEnabled();
  return jsonResponse(200, {
    requests: requests.map((record) => ({
      ...withListedResult(record, includeResultOutput),
      ...(clientView ? { items: snapshotItemsOf(record.items) } : {}),
      // FIX-2853: the retry route's own rule, as a session's turns carry it.
      retryable: isRequestPublicReentryAllowed(record, ctx.publicReentrySources)
    }))
  });
}

/**
 * A request as the session list sends it: its stored `result` through
 * `projectRequestResult`. A record with no `result` (unfinished, or written
 * before results were stored) is sent as it is.
 */
function withListedResult(
  record: RequestRecord,
  includeOutput: boolean
): RequestRecord | (Omit<RequestRecord, "result"> & { result: ProjectedRequestResult }) {
  const result = record.result;
  if (result == null) return record;
  return { ...record, result: projectRequestResult(result, includeOutput) };
}

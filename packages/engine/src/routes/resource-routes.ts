/**
 * Resource content and CRUD route handlers for client-visible resources.
 *
 * These routes implement the content fetch and mutation endpoints gated by
 * the `client` config declared on resource definitions. Only resources with
 * an explicit `client` configuration are accessible.
 *
 * Every handler that lists or reads a collection key asks
 * {@link ownerKeyAdmits} for the session's user, and every handler that
 * writes or deletes one asks {@link ownerWriteRefusal}: the fence the resource
 * handle applies to a run. A row keyed to an owner is absent from a read and
 * refused on a write, except through its owner-private collection, to its
 * owner, or through its owner-writes collection, read by anyone and written
 * by its owner.
 */
import type {
  FlowInstance,
  ProjectedResourceCollectionConfig,
  JsonObject,
  ResourceCollectionConfig,
  ResourceQuery,
} from "@flow-state-dev/core/types";
import { extractBareTopic, getPatternPrefix, isProjectedResourceCollection, matchesPattern, searchProjectedRecords } from "@flow-state-dev/core/types";
import { resolveClientData } from "@flow-state-dev/core/helpers";
import { registryHasViews, type FlowRegistry } from "../registry/flow-registry";
import type { SessionRecord, StoreRegistry } from "../stores/types";
import { toBareState, toBareStates } from "../stores/resource-state-views";
import {
  resolveOwnerFlow,
  jsonResponse,
  loadCheckedSession,
  unknownSessionResponse,
  parseJsonBody,
} from "./route-utils";
import {
  normalizeResourceState,
  parseResourceWriteState,
} from "../resources/normalize-resource-state";
import { normalizeScopeResourceContent } from "../context/resource-registry";
import { ValidationError } from "../errors/flow-error";
import { ownerKeyAdmits, ownerKeyMaySeed, ownerWriteRefusal } from "../resources/owner-private";
import { ownedWrite } from "../resources/resource-indexes";
import { entryStorageKey } from "../resources/scope-address";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import { isJsonObject } from "../utils/json-helpers";
import {
  buildProjectedResourceContextFromSession,
  findResourceConfig,
  getPersistedData,
  isCollectionConfig,
  readExternalCollectionState,
  readPersistedFile,
  renderContent,
  type ResourceOwnerFlow,
} from "../resources/internal";
import {
  readSessionScopeWithLineage,
  sessionKeyScopeId,
  sessionKeySharesLineage,
  sessionStorageScope,
} from "../resources/lineage-scope";
import { contentFileOf, resourceContentWriter, type ContentAddress } from "../resources/resource-content";
import { entryNotice, publishSessionResourceChange } from "../bus/scope-changes";
import { fileResponse } from "./blob-routes";

type ResourceRouteContext = {
  registry: FlowRegistry;
  stores: StoreRegistry;
  // FIX-682.
  /**
   * Tenant id from the request header. Namespaces the session lookup
   * so resource reads/writes land in the calling tenant's session scope.
   */
  tenantId?: string;
  /**
   * The session the owner check read and admitted the caller to
   * (`RouteAuthResult.session`). Every route here reads and writes only under
   * that session.
   */
  checkedSession?: SessionRecord | null;
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// FIX-1506; FIX-2426.
/**
 * A browser's write to a session collection item: publish the session's
 * topic, narrowed to the item, so the session's other live views read again.
 * No request made it, so it names none, and every view hears it,
 * the writer's own included. A row only its owner may read is published on
 * the bare session topic instead (`noticePathFor`). A lineage-shared key also
 * reaches the owner's user topic once the host has a view.
 */
function publishSessionResource(
  ctx: ResourceRouteContext,
  session: SessionRecord,
  flowResources: unknown,
  sessionId: string,
  storageKey: string,
  collection: object
): void {
  // FIX-2623 D1: through the one publish surface. Lineage sharing is the
  // stored key's (the same rule the write above routed by), and the owner is
  // the session record this handler loaded.
  publishSessionResourceChange(ctx.stores.bus, {
    sessionId,
    ownerUserId: session.userId,
    tenantId: ctx.tenantId,
    notice: entryNotice(collection, storageKey),
    lineageShared: sessionKeySharesLineage(flowResources, storageKey),
    hostHasViews: registryHasViews(ctx.registry),
    ownerOrgId: session.orgId,
    ownerFlowId: session.flowId ?? session.flowKind,
    storageKey
  });
}

/** Absent unless `ownerKeyMaySeed` admits the key for this user against the template scope's collections. */
async function resolveTemplateRaw(
  ctx: ResourceRouteContext,
  flow: ResourceOwnerFlow,
  sessionId: string,
  session: SessionRecord,
  config: { contentTemplateRef?: string }
): Promise<string | undefined> {
  const userId = session.userId;
  if (!config.contentTemplateRef) return undefined;
  const templateFound = findResourceConfig(flow, config.contentTemplateRef);
  if (!templateFound) return undefined;
  const scopeConfigs = Object.values(flow.resources ?? {}).filter(
    (entry) => (entry as { scope?: unknown } | null)?.scope === templateFound.scope
  );
  if (!ownerKeyMaySeed(templateFound.storageKey, userId, scopeConfigs)) return undefined;
  const templateData = await getPersistedData(ctx, flow, sessionId, templateFound.scope, ctx.tenantId, session);
  return templateData?.content[templateFound.storageKey];
}

/** The session a route names and the flow that owns it, or the answer to send instead. */
async function addressSession(
  ctx: ResourceRouteContext,
  sessionId: string
): Promise<{ session: SessionRecord; flow: FlowInstance } | Response> {
  const session = await loadCheckedSession(ctx.stores.session, sessionId, ctx.tenantId, ctx.checkedSession);
  if (!session) return unknownSessionResponse(sessionId);
  const owner = resolveOwnerFlow(ctx.registry, session);
  return owner.denied ?? { session, flow: owner.flow };
}

/** {@link addressSession}, with the resource `ref` names in that flow. */
async function addressResource(ctx: ResourceRouteContext, route: { sessionId: string; ref: string }) {
  const addressed = await addressSession(ctx, route.sessionId);
  if (addressed instanceof Response) return addressed;
  const found = findResourceConfig(addressed.flow, route.ref);
  if (!found) return jsonResponse(404, { error: `Unknown resource "${route.ref}"` });
  return { ...addressed, ...found };
}

/** {@link addressResource}, refusing a resource that is not a collection. */
async function addressCollection(ctx: ResourceRouteContext, route: { sessionId: string; ref: string }) {
  const addressed = await addressResource(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { config } = addressed;
  if (!isCollectionConfig(config)) return jsonResponse(400, { error: `"${route.ref}" is not a collection` });
  return { ...addressed, config };
}

/** The storage key `topic` names in a collection ({@link entryStorageKey}), or the 400 to send instead. */
function itemKey(config: ResourceCollectionConfig, topic: string): string | Response {
  return (
    entryStorageKey(config, topic) ??
    jsonResponse(400, { error: `Topic "${topic}" does not match collection pattern` })
  );
}

/** Where a session-scoped key's content is stored: the session's own address, or its lineage's. */
function sessionContentAddress(session: SessionRecord, scopeId: string, key: string): ContentAddress {
  return { scopeType: sessionStorageScope(session, scopeId), scopeId, key, incarnation: session.incarnationToken };
}

/** The answer to a body that has the form of a stored file's reference, which only the server writes. */
function reservedContentResponse(): Response {
  return jsonResponse(400, { error: "Content can't have the form of a stored file's reference" });
}

// ---------------------------------------------------------------------------
// Route Handlers
// ---------------------------------------------------------------------------

/**
 * GET /sessions/:sessionId/resources/:ref/content
 * Fetches rendered content for a single resource.
 */
export async function handleGetResourceContent(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_resource_content" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressResource(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope, storageKey } = addressed;

  // Must be a single resource, not a collection
  if (isCollectionConfig(config)) {
    return jsonResponse(400, { error: `"${route.ref}" is a collection — use /:ref/:topic/content` });
  }

  // Check client.content.read permission
  if (!config.client?.content?.read) {
    return jsonResponse(403, { error: `Content read not permitted for "${route.ref}"` });
  }

  const data = await getPersistedData(ctx, flow, route.sessionId, scope, ctx.tenantId, session);
  if (!data) return jsonResponse(404, { error: "Scope data not found" });

  const state = normalizeResourceState(config, data.resources[storageKey]);
  // Nothing persisted yet: serve the content the definition declares
  // (`content` / `contentFile`), the same body a run's context is seeded with.
  // Otherwise a declared document no run has written reads as null here while
  // every block that reads it sees its body.
  const file = data.files[storageKey];
  const rawContent =
    file !== undefined
      ? undefined
      : (data.content[storageKey] ?? normalizeScopeResourceContent({ [storageKey]: config }, undefined)[storageKey]);
  const templateRaw = await resolveTemplateRaw(ctx, flow, route.sessionId, session, config);
  const content = await renderContent(config, rawContent, state, templateRaw);

  return jsonResponse(200, { ref: route.ref, content, ...(file !== undefined ? { file } : {}) });
}

/**
 * GET /sessions/:sessionId/resources/:ref/:topic/content
 * Fetches rendered content for a collection item.
 */
export async function handleGetCollectionResourceContent(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_collection_item_content" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressCollection(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  if (!config.client?.content?.read) {
    return jsonResponse(403, { error: `Content read not permitted for "${route.ref}"` });
  }

  const storageKey = itemKey(config, route.topic);
  if (storageKey instanceof Response) return storageKey;
  if (!ownerKeyAdmits(config, storageKey, session.userId)) {
    return jsonResponse(404, { error: `Item "${route.topic}" not found in "${route.ref}"` });
  }

  // FIX-858: projected collections have no stored content — the state is read
  // through the app store and the content is template-rendered from it.
  if (isProjectedResourceCollection(config)) {
    const extCtx = buildProjectedResourceContextFromSession(session, scope, route.sessionId, _request.signal);
    const extState = await readExternalCollectionState(
      config,
      extractBareTopic(config.pattern, storageKey),
      extCtx
    );
    if (extState === undefined) {
      return jsonResponse(404, { error: `Item "${route.topic}" not found in "${route.ref}"` });
    }
    const templateRaw = await resolveTemplateRaw(ctx, flow, route.sessionId, session, config);
    const content = await renderContent(config, undefined, extState, templateRaw);
    return jsonResponse(200, { ref: route.ref, topic: route.topic, content });
  }

  const data = await getPersistedData(ctx, flow, route.sessionId, scope, ctx.tenantId, session);
  if (!data) return jsonResponse(404, { error: "Scope data not found" });

  const instanceState = data.resources[storageKey];
  if (instanceState === undefined) {
    return jsonResponse(404, { error: `Item "${route.topic}" not found in "${route.ref}"` });
  }

  const state = isJsonObject(instanceState) ? instanceState : {};
  const rawContent = data.content[storageKey];
  const templateRaw = await resolveTemplateRaw(ctx, flow, route.sessionId, session, config);
  const content = await renderContent(config, rawContent, state as JsonObject, templateRaw);
  const file = data.files[storageKey];

  return jsonResponse(200, { ref: route.ref, topic: route.topic, content, ...(file !== undefined ? { file } : {}) });
}

// FIX-367.
/**
 * GET /sessions/:sessionId/resources/:ref/file
 * GET /sessions/:sessionId/resources/:ref/:topic/file
 *
 * The bytes of the file a resource's or an entry's content is. Whoever may read
 * the content may read the file: the same `client.content.read`, and the same
 * owner check on the key. 404 when the content is text, or there is none.
 */
export async function handleGetResourceFile(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_resource_file" | "get_collection_item_file" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressResource(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;
  const entry = isCollectionConfig(config);
  if (entry !== (route.kind === "get_collection_item_file")) {
    return jsonResponse(400, { error: entry ? `"${route.ref}" is a collection — use /:ref/:topic/file` : `"${route.ref}" is not a collection` });
  }
  if (!config.client?.content?.read) {
    return jsonResponse(403, { error: `Content read not permitted for "${route.ref}"` });
  }
  const name = route.kind === "get_collection_item_file" ? `Item "${route.topic}" in "${route.ref}"` : `"${route.ref}"`;
  const noFile = () => jsonResponse(404, { error: `${name} holds no file` });
  let storageKey = addressed.storageKey;
  if (isCollectionConfig(config) && route.kind === "get_collection_item_file") {
    const key = itemKey(config, route.topic);
    if (key instanceof Response) return key;
    if (!ownerKeyAdmits(config, key, session.userId)) return noFile();
    storageKey = key;
  }
  const file = await readPersistedFile(ctx, flow, session, { scope, storageKey, tenantId: ctx.tenantId, entry, flowIsolation: config.flowIsolation });
  return file === undefined ? noFile() : fileResponse(file);
}

/**
 * POST /sessions/:sessionId/resources/:ref
 * Creates a new item in a collection resource.
 */
export async function handleCreateCollectionResource(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "create_collection_item" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressCollection(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  // FIX-858: projected collections are read-only — no write reaches FSD storage.
  // The definer already forbids client.content.create, so this is defense in depth.
  if (isProjectedResourceCollection(config)) {
    return jsonResponse(403, { error: `"${route.ref}" is a read-only projected collection` });
  }

  if (!config.client?.content?.create) {
    return jsonResponse(403, { error: `Create not permitted for "${route.ref}"` });
  }

  const body = await parseJsonBody(request);
  const topic = body.topic;
  if (typeof topic !== "string" || topic.trim().length === 0) {
    return jsonResponse(400, { error: "Missing or invalid topic" });
  }

  const storageKey = itemKey(config, topic.trim());
  if (storageKey instanceof Response) return storageKey;
  const createRefusal = ownerWriteRefusal(config, storageKey, session.userId);
  if (createRefusal !== undefined) {
    return jsonResponse(403, { error: createRefusal });
  }

  // Only session-scoped for now (Phase 1 simplification)
  if (scope !== "session") {
    return jsonResponse(501, { error: "Collection mutations only supported for session scope" });
  }

  // Seed from the schema's parse of `{}` — the route carries no initial state.
  // A schema whose parse of `{}` fails, or does not settle, has no seed this
  // route can supply, so 400 is the honest answer rather than a `{}` the schema
  // rejects on arrival.
  let initialState: JsonObject;
  try {
    initialState = parseResourceWriteState(config.stateSchema, {}, storageKey);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    return jsonResponse(400, { error: error.message });
  }

  const content = typeof body.content === "string" ? body.content : undefined;
  // Before the key is won: a refused body must not leave an entry behind.
  if (contentFileOf(content) !== undefined) return reservedContentResponse();

  // FIX-1068: state and content must land at the SAME address, and that address
  // belongs to whichever declaration owns this KEY — not to the collection the
  // route names, which may be a broader pattern that merely accepts it.
  const scopeId = sessionKeyScopeId(session, flow.resources, storageKey, ctx.tenantId);

  // Win the key first, then write content. `expectedVersion: 0` is
  // create-if-absent, so a loser returns below without ever reaching
  // `ContentStore`, and its 409 is terminal — never retried into an overwrite.
  const inserted = await ctx.stores.resourceState.set(
    sessionStorageScope(session, scopeId),
    scopeId,
    storageKey,
    initialState,
    0,
    ownedWrite(flow.id)
  );
  if (!inserted.ok) {
    return jsonResponse(409, { error: `Item "${topic}" already exists` });
  }

  // The item is live from here, but its content is not final until the write
  // below lands. Three accepted residuals follow, all of them cross-record
  // atomicity (FIX-854), a declared non-goal — stated rather than approximated,
  // because a version cannot tell this generation from its successor:
  //
  //   1. this write fails -> the await is bare, so the request fails, but the
  //      item exists anyway with no content row: live and listable, reading back
  //      as `content: null` (not ""), a retry gets an honest 409, and repair is
  //      the content PATCH route (which needs exactly the state row now
  //      committed, and the `content.update` grant). A template-backed
  //      collection loses only the repair half — `renderContent` checks the
  //      template branches before `rawContent`, so it reads fine either way —
  //      but this write is deliberately not guarded on the template config, so
  //      the half-commit is identical there;
  //   2. a DELETE lands in the window -> this body is orphaned behind the
  //      tombstone, and a later create with no content surfaces it as current;
  //   3. a PATCH lands in the window -> it is acknowledged 200 and then
  //      overwritten here.
  //
  // Only (1) surfaces as an error, and it understates what happened; (2) and
  // (3) are silent.
  //
  // All three are pinned by tests in `resource-collection-routes.test.ts`.
  // Client-facing guidance: `apps/docs` -> resources / client access.
  if (content !== undefined) {
    await resourceContentWriter(ctx.stores).writeText(sessionContentAddress(session, scopeId, storageKey), content);
  }

  publishSessionResource(ctx, session, flow.resources, route.sessionId, storageKey, config);
  return jsonResponse(201, { topic: topic.trim() });
}

/**
 * PATCH /sessions/:sessionId/resources/:ref/:topic/content
 * Updates the content of a resource or collection item.
 */
export async function handleUpdateResourceContent(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "update_resource_content" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressResource(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  if (isCollectionConfig(config)) {
    // FIX-858: projected collections are read-only (defense in depth).
    if (isProjectedResourceCollection(config)) {
      return jsonResponse(403, { error: `"${route.ref}" is a read-only projected collection` });
    }
    if (!config.client?.content?.update) {
      return jsonResponse(403, { error: `Update not permitted for "${route.ref}"` });
    }
  } else {
    // Single resource update is not supported (per acceptance criteria — CRUD is collection-only)
    return jsonResponse(400, { error: "Content mutation is only available for collection resources" });
  }

  if (scope !== "session") {
    return jsonResponse(501, { error: "Collection mutations only supported for session scope" });
  }

  const body = await parseJsonBody(request);
  const content = body.content;
  if (typeof content !== "string") {
    return jsonResponse(400, { error: "Missing or invalid content" });
  }
  if (contentFileOf(content) !== undefined) return reservedContentResponse();

  const storageKey = itemKey(config, route.topic);
  if (storageKey instanceof Response) return storageKey;
  const updateRefusal = ownerWriteRefusal(config, storageKey, session.userId);
  if (updateRefusal !== undefined) {
    return jsonResponse(403, { error: updateRefusal });
  }
  // FIX-1068: addressed by the key's owner, so read and write land where a
  // block would rather than where the named route would.
  const scopeId = sessionKeyScopeId(session, flow.resources, storageKey, ctx.tenantId);
  const existing = await ctx.stores.resourceState.get(sessionStorageScope(session, scopeId), scopeId, storageKey);
  if (existing === undefined) {
    return jsonResponse(404, { error: `Item "${route.topic}" not found in "${route.ref}"` });
  }

  // Text in place of whatever the item held: a file it was goes.
  await resourceContentWriter(ctx.stores).writeText(sessionContentAddress(session, scopeId, storageKey), content);

  publishSessionResource(ctx, session, flow.resources, route.sessionId, storageKey, config);
  return jsonResponse(200, { ref: route.ref, topic: route.topic });
}

// ---------------------------------------------------------------------------
// FIX-427 — list-state, get-state, manifest
// ---------------------------------------------------------------------------

const STATE_LIST_DEFAULT_LIMIT = 50;
const STATE_LIST_MAX_LIMIT = 200;

function hasTruthyFlag(record: Record<string, unknown> | undefined): boolean {
  if (!record) return false;
  for (const v of Object.values(record)) if (v === true) return true;
  return false;
}

// FIX-858.
/**
 * GET /sessions/:sessionId/resources/:ref?limit=&cursor=&topicPrefix=
 *
 * Returns one cursor-paged page of a collection's per-item state, plus an
 * opaque `nextCursor` when more rows remain (absent = last page). Gated by
 * `client.state.read`; works for session, user, and org scope.
 *
 * Store-backed collections page by keyset over lexicographically-sorted storage
 * keys (`cursor` = the last key returned). Projected collections push
 * the page down to the app's `search` hook and pass its opaque cursor straight
 * through — the framework never enumerates the app store.
 */
export async function handleListCollectionState(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "list_collection_state" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressCollection(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  if (config.client?.state?.read !== true) {
    return jsonResponse(403, { error: `State read not permitted for "${route.ref}"` });
  }

  const url = new URL(request.url);
  const limitParam = url.searchParams.get("limit");
  const cursor = url.searchParams.get("cursor") ?? undefined;
  const topicPrefix = url.searchParams.get("topicPrefix") ?? undefined;

  const limit = limitParam !== null ? Number.parseInt(limitParam, 10) : STATE_LIST_DEFAULT_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > STATE_LIST_MAX_LIMIT) {
    return jsonResponse(400, { error: `limit must be 1–${STATE_LIST_MAX_LIMIT}` });
  }

  // FIX-858: projected collections read through their `search` hook — the app
  // engine runs the page. The opaque `nextCursor` is the app's, echoed back
  // verbatim on the next request. `topicPrefix` maps to the query's `prefix`.
  if (isProjectedResourceCollection(config)) {
    const extCtx = buildProjectedResourceContextFromSession(session, scope, route.sessionId, request.signal);
    const query: ResourceQuery = {
      limit,
      ...(cursor !== undefined ? { cursor } : {}),
      ...(topicPrefix !== undefined ? { prefix: topicPrefix } : {}),
    };
    const { hits, nextCursor } = await searchProjectedRecords(
      config as unknown as ProjectedResourceCollectionConfig,
      query,
      extCtx
    );
    const items = await Promise.all(
      hits
        .filter((hit) => ownerKeyAdmits(config, hit.storageKey, session.userId))
        .map(async (hit) => ({
          topic: extractBareTopic(config.pattern, hit.storageKey),
          storageKey: hit.storageKey,
          clientData: await resolveClientData(config, hit.state as JsonObject),
        }))
    );
    return jsonResponse(200, { items, ...(nextCursor !== undefined ? { nextCursor } : {}) });
  }

  let persisted: Record<string, JsonObject>;
  if (scope === "session") {
    // Read only this collection's keys (its pattern prefix) instead of the
    // whole scope. An empty prefix (e.g. `[topic]/observations`) falls back to
    // getAll.
    const keyPrefix = getPatternPrefix(config.pattern);
    // FIX-1068: a prefix spans both buckets when a narrower private collection
    // sits under a shared one, so this is the same lineage-merged read the
    // execution path performs — per-key ownership, not one address for the lot.
    persisted = toBareStates(
      await readSessionScopeWithLineage(session, flow.resources, ctx.tenantId, (scopeType, scopeId) =>
        keyPrefix
          ? ctx.stores.resourceState.getByPrefix(scopeType, scopeId, `${keyPrefix}/`)
          : ctx.stores.resourceState.getAll(scopeType, scopeId)
      )
    );
  } else {
    // User/org scope: resolve the persisted record via the shared scope
    // resolver (honors flowIsolation). A missing user/org record is a valid
    // empty collection — the user simply hasn't written anything yet — so it
    // reads as `{}`, never a 500. The pattern filter below applies identically.
    const data = await getPersistedData(ctx, flow, route.sessionId, scope, ctx.tenantId, session);
    persisted = data?.resources ?? {};
  }
  const matchedKeys = Object.keys(persisted)
    .filter((k) => matchesPattern(config.pattern, k))
    .filter((k) => ownerKeyAdmits(config, k, session.userId))
    .filter((k) => topicPrefix === undefined || k.startsWith(topicPrefix))
    .sort();

  // Keyset pagination: `cursor` is the last storage key of the prior page, so
  // the next page is every matched key strictly after it. Stable under inserts
  // (unlike an offset) and needs no total.
  const startKeys = cursor !== undefined ? matchedKeys.filter((k) => k > cursor) : matchedKeys;
  const pageKeys = startKeys.slice(0, limit);
  const hasMore = startKeys.length > limit;
  const items: Array<{ topic: string; storageKey: string; clientData?: unknown }> = [];
  for (const key of pageKeys) {
    const state = isJsonObject(persisted[key]) ? (persisted[key] as JsonObject) : {};
    items.push({
      topic: extractBareTopic(config.pattern, key),
      storageKey: key,
      clientData: await resolveClientData(config, state),
    });
  }

  const nextCursor = hasMore ? pageKeys[pageKeys.length - 1] : undefined;
  return jsonResponse(200, { items, ...(nextCursor !== undefined ? { nextCursor } : {}) });
}

/**
 * GET /sessions/:sessionId/resources/:ref/:topic
 *
 * Returns a single collection item's state. 200 with `null` body if the topic
 * is not present in the collection. Gated by `client.state.read`. Works for
 * session, user, and org scope; for user/org a missing scope record (no item
 * written yet) reads as a not-present topic (200 + null), never an error.
 */
export async function handleGetCollectionResourceState(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_collection_item_state" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressCollection(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  if (config.client?.state?.read !== true) {
    return jsonResponse(403, { error: `State read not permitted for "${route.ref}"` });
  }

  const storageKey = itemKey(config, route.topic);
  if (storageKey instanceof Response) return storageKey;
  if (!ownerKeyAdmits(config, storageKey, session.userId)) {
    // Read as not present, the answer an absent topic gets.
    return jsonResponse(200, null);
  }

  let value: JsonObject | undefined;
  if (isProjectedResourceCollection(config)) {
    // FIX-858: read-through to the app store, not FSD storage. The bare topic is
    // the app's within-scope row key.
    const extCtx = buildProjectedResourceContextFromSession(session, scope, route.sessionId, _request.signal);
    value = await readExternalCollectionState(
      config,
      extractBareTopic(config.pattern, storageKey),
      extCtx
    );
  } else if (scope === "session") {
    value = toBareState(
      await ctx.stores.resourceState.get(
        sessionStorageScope(session, sessionKeyScopeId(session, flow.resources, storageKey, ctx.tenantId)),
        sessionKeyScopeId(session, flow.resources, storageKey, ctx.tenantId),
        storageKey
      )
    );
  } else {
    // User/org scope: resolve via the shared scope resolver (honors
    // flowIsolation). A missing user/org record means the topic isn't present
    // yet, which the not-present branch below already handles as 200 + null.
    const data = await getPersistedData(ctx, flow, route.sessionId, scope, ctx.tenantId, session);
    value = data?.resources[storageKey];
  }
  if (value === undefined) {
    // 200 + null body: the topic isn't present, but the collection itself is
    // readable. Distinguishes "no such item" from "no permission" or "no
    // collection" without forcing callers to special-case 404.
    return jsonResponse(200, null);
  }

  const state = isJsonObject(value) ? (value as JsonObject) : {};
  const clientData = await resolveClientData(config, state);
  const bareTopic = extractBareTopic(config.pattern, storageKey);
  if (clientData === undefined) {
    // No client.data projection (and no expose/exclude). The production
    // surface intentionally returns metadata only, but app developers
    // calling this endpoint directly get little signal. Add a hint
    // pointing at the debug endpoint or the missing config (FIX-579 §3.6).
    return jsonResponse(200, {
      topic: bareTopic,
      storageKey,
      hint:
        "no client.data configured; declare client.data or use /debug/resources for full state"
    });
  }
  return jsonResponse(200, {
    topic: bareTopic,
    storageKey,
    clientData
  });
}

/**
 * GET /sessions/:sessionId/manifest
 *
 * Returns the static set of public resources exposed by the session's flow,
 * along with each one's declared client capabilities. Pure metadata; no
 * permission gate beyond session existence — the manifest is the public
 * surface, by design.
 */
export async function handleGetResourceManifest(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "get_resource_manifest" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressSession(ctx, route.sessionId);
  if (addressed instanceof Response) return addressed;
  const { session, flow } = addressed;

  const flatResources = (flow.resources ?? {}) as Record<string, unknown>;
  const entries: Array<Record<string, unknown>> = [];

  for (const [ref, raw] of Object.entries(flatResources)) {
    const isCollection = isCollectionConfig(raw);
    if (!isCollection && typeof raw !== "object") continue;
    const cfg = raw as Record<string, unknown>;
    const client = cfg.client as Record<string, unknown> | undefined;
    if (!client) continue;

    const content = client.content as Record<string, unknown> | undefined;
    const state = client.state as Record<string, unknown> | undefined;
    // clientData ships whenever the resource actually delivers per-item
    // state. For collections that's `state.read === true` — the
    // list/get-state routes and snapshot prefetch both gate on it. For
    // single resources, a declared projection (`data` / `expose` /
    // `exclude`) is the opt-in; content-only resources stay state-private.
    const hasProjection =
      typeof client.data === "function" ||
      Array.isArray(client.expose) ||
      Array.isArray(client.exclude);
    const hasClientData = isCollection ? state?.read === true : hasProjection;

    // Inclusion rule: presence of any client-visible affordance — a truthy
    // permission flag in `content`/`state`, or a `data` projection. Mirrors
    // the snapshot's inclusion rule (snapshot emits an entry whenever any
    // client surface exists). All-false / empty `client: {}` is treated as
    // private.
    const anyTruthy =
      hasClientData ||
      hasTruthyFlag(content) ||
      hasTruthyFlag(state);
    if (!anyTruthy) continue;

    const scope = cfg.scope as string;

    const entry: Record<string, unknown> = {
      ref,
      kind: isCollection ? "collection" : "single",
      scope,
      hasClientData,
      client: {
        ...(content ? { content: { ...content } } : {}),
        ...(state ? { state: { ...state } } : {})
      }
    };

    if (isCollection) {
      entry.pattern = (cfg.pattern as string | undefined) ?? "";
      entry.prefetchWindow = typeof cfg.prefetchWindow === "number"
        ? cfg.prefetchWindow
        : 0;
    }

    entries.push(entry);
  }

  return jsonResponse(200, {
    flowKind: session.flowKind,
    resources: entries
  });
}

/**
 * DELETE /sessions/:sessionId/resources/:ref/:topic
 * Deletes a collection item.
 */
export async function handleDeleteCollectionResource(
  _request: Request,
  route: Extract<ParsedFlowRoute, { kind: "delete_collection_item" }>,
  ctx: ResourceRouteContext
): Promise<Response> {
  const addressed = await addressCollection(ctx, route);
  if (addressed instanceof Response) return addressed;
  const { session, flow, config, scope } = addressed;

  // FIX-858: projected collections are read-only (defense in depth).
  if (isProjectedResourceCollection(config)) {
    return jsonResponse(403, { error: `"${route.ref}" is a read-only projected collection` });
  }

  if (!config.client?.content?.delete) {
    return jsonResponse(403, { error: `Delete not permitted for "${route.ref}"` });
  }

  if (scope !== "session") {
    return jsonResponse(501, { error: "Collection mutations only supported for session scope" });
  }

  const storageKey = itemKey(config, route.topic);
  if (storageKey instanceof Response) return storageKey;
  const deleteRefusal = ownerWriteRefusal(config, storageKey, session.userId);
  if (deleteRefusal !== undefined) {
    return jsonResponse(403, { error: deleteRefusal });
  }
  // Conflict before anything is deleted — the create route's rule, mirrored.
  // `undefined` means no live row, i.e. `expectedVersion: 0`, so an absent key
  // stays an idempotent 200 while a create landing in the window makes this
  // request a loser rather than letting it remove what it never saw.
  //
  // The version is the one this read observed, not one the caller supplied, so
  // the window closed is this route's own: a DELETE issued from an already
  // stale client view still reads the live row here and removes it. A
  // caller-supplied precondition is separate surface (FIX-1006).
  const scopeId = sessionKeyScopeId(session, flow.resources, storageKey, ctx.tenantId);
  const existing = await ctx.stores.resourceState.get(sessionStorageScope(session, scopeId), scopeId, storageKey);
  const removed = await ctx.stores.resourceState.delete(
    sessionStorageScope(session, scopeId),
    scopeId,
    storageKey,
    existing?.version ?? 0
  );
  if (!removed.ok) {
    return jsonResponse(409, {
      error: `Item "${route.topic}" was modified concurrently; re-read it and retry`,
    });
  }

  // The residual sequencing does not close, stated rather than engineered
  // around: a recreation landing between these two statements loses its content
  // to this delete. `ContentStore` is last-write-wins by decision, so no state
  // predicate fences it, and closing it is cross-record atomicity (FIX-854).
  await resourceContentWriter(ctx.stores).delete(sessionContentAddress(session, scopeId, storageKey));

  publishSessionResource(ctx, session, flow.resources, route.sessionId, storageKey, config);
  return jsonResponse(200, { ref: route.ref, topic: route.topic });
}

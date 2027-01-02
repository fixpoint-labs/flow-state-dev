/**
 * Privileged debug snapshot builder for the DevTool's Resources panel.
 *
 * Walks the flat `flow.resources` record by accessor name and groups entries
 * that share a config object identity (dual-registration). For each group it
 * emits one `DebugResourceEntry` containing the raw server-side state, a
 * client-view projection (the result of `config.client.data(state)`, wrapped
 * in `{ ok, ... }`), content metadata, and a snapshot of the resource's
 * `client.*` config so the panel can render projection badges.
 *
 * Bypasses `buildResourceSnapshot` and its `client.*` shaping by design —
 * production client semantics live elsewhere. It does not bypass a
 * definition's `secret` fields: those are omitted from every state it returns. Off-by-default at the route
 * gate (`debugEndpointsEnabled` / `FSDEV_DEBUG_ENDPOINTS=1`).
 *
 * It does not bypass the owner-private key fence. These reads go to the store,
 * not the resource handle, so every collection key they surface is checked
 * against the collection's pattern and against {@link ownerKeyAdmits} for the
 * session's user: the same fence the handle applies to a run in that session.
 */
import type {
  JsonObject,
  ResourceCollectionConfig,
  ResourceConfig
} from "@flow-state-dev/core/types";
import { extractBareTopic, getPatternPrefix, isProjectedResourceCollection, matchesPattern } from "@flow-state-dev/core/types";
import {
  hasClientProjection,
  omitSecretFields,
  resolveClientData,
  errorText
} from "@flow-state-dev/core/helpers";
import type {
  DebugClientView,
  DebugCollectionResource,
  DebugCollectionResourcesResponse,
  DebugResourceClientConfig,
  DebugResourceEntry,
  DebugResourcesResponse
} from "@flow-state-dev/contracts/types/debug-resources";
import {
  getPersistedData,
  isCollectionConfig,
  type PersistedScope,
  type ResolvedResourceScope,
  type ResourceFlowLike,
  type ResourceOwnerFlow,
  type ResourcePersistenceContext
} from "../resources/internal";
import { describeContentFile, type splitStoredContent } from "../resources/resource-content";
import { resourceStorageKeys } from "../resources/storage-keys";
import type { SessionRecord } from "../stores/types";
import { resolveRecordOwner } from "../context/record-owner";
import { ownerKeyAdmits } from "../resources/owner-private";
import { isJsonObject } from "../utils/json-helpers";
import { isResourceConfig, loadCheckedSession } from "./route-utils";

/**
 * Compute the client-view projection for a single resource state, through the
 * same {@link resolveClientData} the client reads use. Wraps the
 * author's `client.data` in try/catch since it can throw. Returns `null` when
 * the entry has no state to project.
 */
export function computeClientView(
  config: ResourceConfig | ResourceCollectionConfig,
  state: JsonObject | null | undefined
): DebugClientView {
  if (state === undefined || state === null) return null;
  if (!config.client) return { ok: false, reason: "no_client_data" };
  // Collections gate state visibility through `client.state.read`. Single
  // resources have no such gate — the projection itself is the opt-in.
  if (isCollectionConfig(config) && config.client.state?.read !== true) {
    return { ok: false, reason: "state_read_false" };
  }
  if (!hasClientProjection(config.client)) {
    return { ok: false, reason: "no_client_data" };
  }
  try {
    const value = resolveClientData(config, state);
    if (value instanceof Promise) {
      // Author-supplied async `data` functions are uncommon but not forbidden.
      // The debug snapshot is synchronous-only; surface as "threw" so the
      // panel renders the same explanatory chip as a real exception.
      throw new Error(
        "client.data returned a Promise; async projection not supported in debug snapshot"
      );
    }
    return { ok: true, value };
  } catch (e) {
    return {
      ok: false,
      reason: "threw",
      error: errorText(e)
    };
  }
}

/** Describe `client.*` for the panel; null `prefetchWindow` means "not declared". */
function describeClientConfig(
  config: ResourceConfig | ResourceCollectionConfig
): DebugResourceClientConfig {
  const client = config.client;
  const hasClient = client !== undefined;
  const data = hasClientProjection(client);
  const contentRead = client?.content?.read === true;
  if (isCollectionConfig(config)) {
    return {
      hasClient,
      data,
      stateRead: config.client?.state?.read === true,
      contentRead,
      prefetchWindow:
        typeof config.prefetchWindow === "number" ? config.prefetchWindow : null
    };
  }
  return {
    hasClient,
    data,
    stateRead: hasClient,
    contentRead,
    prefetchWindow: null
  };
}

// BR-12, BR-14.
/**
 * The two permission settings, reporting what is *true* of the resource.
 *
 * The field answers "can this be written", not "did an author type a key".
 * For every config that HAS a `writable` field the two coincide, so the key is
 * present only when it was declared and an absent key still means writable —
 * the framework's default, and the rule a reader must not get backwards.
 *
 * **A projected collection is the case where they come apart.** Its config has
 * no `writable` field at all — `ProjectedResourceCollectionConfig` calls
 * read-only "structural, not a flag" — and the registry refuses it every
 * mutator. Staying literal there would report "declared nothing", which the
 * reader is told to take as writable, leaving a genuinely unwritable
 * collection unmarked. That is a false negative, and the failure taxonomy is
 * explicit that a wrong mark is the worse direction than silence.
 *
 * `llmWritable` gets no such treatment: a projected collection has no
 * model-write door to describe, so the key stays absent rather than inventing
 * an answer.
 */
export function describePermissions(
  config: ResourceConfig | ResourceCollectionConfig
): { writable?: boolean; llmWritable?: boolean } {
  if (isProjectedResourceCollection(config)) {
    return { writable: false };
  }
  return {
    ...(typeof config.writable === "boolean" ? { writable: config.writable } : {}),
    ...(typeof config.llmWritable === "boolean"
      ? { llmWritable: config.llmWritable }
      : {})
  };
}

export interface ResourceGroup {
  config: ResourceConfig | ResourceCollectionConfig;
  aliases: string[];
  scope: ResolvedResourceScope;
  // FIX-591.
  /** Canonical persisted storage key for this group. */
  storageKey: string;
}

/**
 * Group `flow.resources` entries by config object identity. Two accessor names
 * pointing at the same DefinedResource collapse into one group; the order of
 * aliases preserves declaration order so `aliases[0]` is the first-encountered
 * name (the panel's primary label).
 */
export function groupResources(flow: ResourceFlowLike): ResourceGroup[] {
  const resources = flow.resources;
  if (
    resources === undefined ||
    typeof resources !== "object" ||
    resources === null
  ) {
    return [];
  }
  const storageKeys = resourceStorageKeys(resources as Record<string, unknown>);
  const groups = new Map<unknown, ResourceGroup>();
  const order: unknown[] = [];
  for (const [name, maybeConfig] of Object.entries(
    resources as Record<string, unknown>
  )) {
    if (!isResourceConfig(maybeConfig) && !isCollectionConfig(maybeConfig)) {
      continue;
    }
    const config = maybeConfig as ResourceConfig | ResourceCollectionConfig;
    const scope = (config as { scope?: string }).scope;
    if (scope !== "session" && scope !== "user" && scope !== "org") continue;
    const existing = groups.get(config);
    if (existing) {
      existing.aliases.push(name);
    } else {
      const group: ResourceGroup = {
        config,
        aliases: [name],
        scope,
        storageKey: storageKeys[name] ?? name
      };
      groups.set(config, group);
      order.push(config);
    }
  }
  return order.map((key) => groups.get(key)!);
}

/**
 * Whether the session's user may see `storageKey` as an item of `config`: the
 * key matches the collection's pattern and the owner-private key fence admits
 * it. A run in the same session sees exactly these keys through the resource
 * handle.
 */
export function collectionKeyVisible(
  config: ResourceCollectionConfig,
  storageKey: string,
  userId: string
): boolean {
  return (
    matchesPattern(config.pattern, storageKey) &&
    ownerKeyAdmits(config, storageKey, userId)
  );
}

/**
 * Count keys in the persisted map the session's user can see in a collection,
 * up to `limit + 1` so the caller can detect truncation without enumerating
 * the full set on org/flow-scope collections.
 */
function countMatchingKeys(
  persisted: Record<string, JsonObject>,
  config: ResourceCollectionConfig,
  userId: string,
  limit: number
): { count: number; truncated: boolean } {
  let count = 0;
  for (const key of Object.keys(persisted)) {
    if (!collectionKeyVisible(config, key, userId)) continue;
    count++;
    if (count > limit) {
      return { count: limit, truncated: true };
    }
  }
  return { count, truncated: false };
}

/**
 * Cheap content-type heuristic. The text-only ContentStore does not record a
 * MIME type, so we use the resource's contentType config when present and
 * fall back to `text/plain` otherwise. Refined further by per-content
 * sniffing in the future if needed.
 */
function deriveContentType(
  config: ResourceConfig | ResourceCollectionConfig
): string {
  const declared = (config as { contentType?: unknown }).contentType;
  if (typeof declared === "string" && declared.length > 0) return declared;
  return "text/plain";
}

/** Display-friendly storage prefix (e.g. "memos/" for "memos/[topic]"). */
function deriveStoragePrefix(pattern: string): string {
  const prefix = getPatternPrefix(pattern);
  return prefix.length === 0 ? "" : `${prefix}/`;
}

/**
 * Build the debug snapshot tree for a session. Returns `null` if the session
 * does not exist or the flow is not registered; callers translate that into
 * the appropriate 404 response.
 */
export async function buildDebugResourceTree(opts: {
  sessionId: string;
  ctx: ResourcePersistenceContext;
  countLimit: number;
  // FIX-682.
  /** Tenant id for namespacing the session lookup. */
  tenantId?: string;
  /** Session the route guard checked (`RouteAuthResult.session`). */
  checkedSession?: SessionRecord | null;
}): Promise<DebugResourcesResponse | null> {
  const { sessionId, ctx, countLimit, tenantId } = opts;
  const session = await loadCheckedSession(
    ctx.stores.session,
    sessionId,
    tenantId,
    opts.checkedSession
  );
  if (!session) return null;
  const owner = resolveRecordOwner(ctx.registry, session);
  if (!owner.ok) return null;
  const flow = owner.flow;

  const groups = groupResources(flow as ResourceFlowLike);

  // Pre-warm distinct scopes in parallel — each scope hits a different store
  // (session/user/org), so the three round trips can overlap.
  const distinctScopes = Array.from(new Set(groups.map((g) => g.scope)));
  const persistedCache = new Map<
    ResolvedResourceScope,
    PersistedScope | null
  >();
  await Promise.all(
    distinctScopes.map(async (scope) => {
      const data = await getPersistedData(
        ctx,
        flow as ResourceOwnerFlow,
        sessionId,
        scope,
        tenantId,
        session
      );
      persistedCache.set(scope, data ?? null);
    })
  );

  const entries: DebugResourceEntry[] = [];
  let counter = 0;
  for (const group of groups) {
    counter++;
    const definitionId = `dr_${counter}`;
    const persisted = persistedCache.get(group.scope) ?? null;
    const clientConfig = describeClientConfig(group.config);
    const permissions = { ...describePermissions(group.config), userVisible: group.config.userVisible === true };
    const primaryName = group.aliases[0]!;

    if (isCollectionConfig(group.config)) {
      const pattern = group.config.pattern;
      if (persisted === null) {
        entries.push({
          definitionId,
          aliases: group.aliases,
          primaryName,
          scope: group.scope,
          isCollection: true,
          collectionPattern: pattern,
          itemCount: 0,
          itemCountTruncated: false,
          storagePrefix: deriveStoragePrefix(pattern),
          clientConfig,
          ...permissions
        });
        continue;
      }
      const { count, truncated } = countMatchingKeys(
        persisted.resources,
        group.config,
        session.userId,
        countLimit
      );
      entries.push({
        definitionId,
        aliases: group.aliases,
        primaryName,
        scope: group.scope,
        isCollection: true,
        collectionPattern: pattern,
        itemCount: count,
        itemCountTruncated: truncated,
        storagePrefix: deriveStoragePrefix(pattern),
        clientConfig,
        ...permissions
      });
      continue;
    }

    // Single resource. Dual-registered aliases share one persisted slot at
    // the group's canonical storage key (FIX-591).
    const rawState = persisted ? persisted.resources[group.storageKey] : undefined;
    const raw: JsonObject | null = isJsonObject(rawState) ? (rawState as JsonObject) : null;
    const state = raw === null ? null : omitSecretFields(group.config, raw);
    entries.push({
      definitionId,
      aliases: group.aliases,
      primaryName,
      scope: group.scope,
      isCollection: false,
      state,
      clientView: computeClientView(group.config, raw),
      ...contentSummary(persisted, group.storageKey, group.config),
      contentVisibleToClient: clientConfig.contentRead,
      clientConfig,
      ...permissions
    });
  }

  return {
    sessionId,
    flowKind: session.flowKind,
    generatedAt: new Date().toISOString(),
    resources: entries
  };
}

/** Outcome of `buildDebugCollectionResources` — distinguishes 404 vs 400. */
export type BuildItemsResult =
  | { ok: true; data: DebugCollectionResourcesResponse }
  | {
      ok: false;
      kind: "session_not_found" | "resource_not_found" | "not_collection" | "bad_request";
      detail?: string;
    };

const MAX_PAGE_LIMIT = 500;
const DEFAULT_PAGE_LIMIT = 50;

/**
 * Build a paginated debug listing of a collection's items, a page at a time
 * ({@link pageDebugKeys}).
 */
export async function buildDebugCollectionResources(opts: {
  sessionId: string;
  ref: string;
  limit: number | null;
  cursor: string | null;
  topicFilter: string | null;
  ctx: ResourcePersistenceContext;
  // FIX-682.
  /** Tenant id for namespacing the session lookup. */
  tenantId?: string;
  /** Session the route guard checked (`RouteAuthResult.session`). */
  checkedSession?: SessionRecord | null;
}): Promise<BuildItemsResult> {
  const { sessionId, ref, ctx, tenantId } = opts;
  const limit = clampLimit(opts.limit);
  if (limit === null) {
    return { ok: false, kind: "bad_request", detail: "invalid_limit" };
  }
  const after = decodeCursor(opts.cursor);
  if (after === undefined) {
    return { ok: false, kind: "bad_request", detail: "invalid_cursor" };
  }

  const session = await loadCheckedSession(
    ctx.stores.session,
    sessionId,
    tenantId,
    opts.checkedSession
  );
  if (!session) return { ok: false, kind: "session_not_found" };
  const owner = resolveRecordOwner(ctx.registry, session);
  if (!owner.ok) return { ok: false, kind: "session_not_found" };
  const flow = owner.flow;

  // Locate the requested config via grouping so dual-registered aliases
  // resolve to the same collection regardless of which name was used.
  const groups = groupResources(flow as ResourceFlowLike);
  const group = groups.find((g) => g.aliases.includes(ref));
  if (!group) return { ok: false, kind: "resource_not_found" };
  if (!isCollectionConfig(group.config)) {
    return { ok: false, kind: "not_collection" };
  }
  const config = group.config;

  const persisted = await getPersistedData(
    ctx,
    flow as ResourceOwnerFlow,
    sessionId,
    group.scope,
    tenantId,
    session
  );
  if (!persisted) {
    return {
      ok: true,
      data: { items: [], nextCursor: null }
    };
  }

  const { page, nextCursor } = pageDebugKeys({
    keys: Object.keys(persisted.resources).filter((k) => collectionKeyVisible(config, k, session.userId)),
    topicOf: (storageKey) => extractBareTopic(config.pattern, storageKey),
    topicFilter: opts.topicFilter,
    limit,
    after
  });
  const items = page.map((one) =>
    describeDebugRecord(config, one, persisted.resources[one.storageKey], persisted)
  );
  return { ok: true, data: { items, nextCursor } };
}

/**
 * One page of `keys` in key order, each with its topic, for either debug
 * listing. `topicFilter` keeps the topics that contain it, in any case. The
 * cursor is opaque: the last key looked at, in base64url.
 */
export function pageDebugKeys(opts: {
  keys: string[];
  topicOf: (storageKey: string) => string;
  topicFilter: string | null;
  limit: number;
  after: string | null;
}): { page: Array<{ topic: string; storageKey: string }>; nextCursor: string | null } {
  const { limit, after } = opts;
  const wanted = (opts.topicFilter ?? "").toLowerCase();
  const allKeys = [...opts.keys].sort();
  const page: Array<{ topic: string; storageKey: string }> = [];
  let scanned = after === null ? 0 : findCursorIndex(allKeys, after);
  for (; scanned < allKeys.length && page.length < limit; scanned++) {
    const storageKey = allKeys[scanned]!;
    const topic = opts.topicOf(storageKey);
    if (topic.toLowerCase().includes(wanted)) page.push({ topic, storageKey });
  }
  return { page, nextCursor: scanned < allKeys.length ? encodeCursor(allKeys[scanned - 1]!) : null };
}

/** One stored record as the debug reads send it: `secret` fields left out, content by size only. */
export function describeDebugRecord(
  config: ResourceConfig | ResourceCollectionConfig,
  { topic, storageKey }: { topic: string; storageKey: string },
  rawState: JsonObject | undefined,
  stored: StoredContent
): DebugCollectionResource {
  const raw: JsonObject | null = isJsonObject(rawState) ? rawState : null;
  return {
    topic,
    storageKey,
    state: raw === null ? null : omitSecretFields(config, raw),
    clientView: computeClientView(config, raw),
    ...contentSummary(stored, storageKey, config),
    contentVisibleToClient: config.client?.content?.read === true
  };
}

/** A page size within the debug listings' bounds, the default when absent, `null` when out of them. */
export function clampLimit(raw: number | null): number | null {
  if (raw === null) return DEFAULT_PAGE_LIMIT;
  if (!Number.isFinite(raw) || raw < 1 || raw > MAX_PAGE_LIMIT) return null;
  return Math.floor(raw);
}

function encodeCursor(storageKey: string): string {
  return Buffer.from(storageKey, "utf-8").toString("base64url");
}

// Strict base64url alphabet, no padding (per RFC 4648 §5).
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

/**
 * Decode a pagination cursor. Returns `null` for an absent cursor (start of
 * list), a decoded string for a valid cursor, and `undefined` when the cursor
 * is malformed (handler returns 400). We validate the input charset up front
 * because Node's `Buffer.from(_, "base64url")` is lenient — it silently
 * ignores invalid characters rather than throwing, so try/catch is not enough
 * to enforce a well-formed cursor.
 */
export function decodeCursor(raw: string | null): string | null | undefined {
  if (raw === null) return null;
  if (raw.length === 0 || !BASE64URL_RE.test(raw)) return undefined;
  return Buffer.from(raw, "base64url").toString("utf-8");
}

/**
 * Resume index after a cursor. Returns the index of the first key strictly
 * greater than the cursor key; uses linear scan since `allKeys` is already
 * sorted and bounded by `debugCountLimit` upstream.
 */
function findCursorIndex(allKeys: string[], cursor: string): number {
  for (let i = 0; i < allKeys.length; i++) {
    if (allKeys[i]! > cursor) return i;
  }
  return allKeys.length;
}

/** Result returned by `lookupDebugContent`. */
export type DebugContentResult =
  | { ok: true; body: string; contentType: string }
  | {
      ok: false;
      kind:
        | "session_not_found"
        | "resource_not_found"
        | "not_collection"
        | "is_collection"
        | "content_not_found";
    };

/**
 * Locate a content blob for a single resource (when `topic` is null) or for
 * one item of a collection. Bypasses `client.content.read` since this is the
 * debug surface. Returns a typed failure when the session, ref, or content
 * cannot be resolved.
 */
export async function lookupDebugContent(opts: {
  sessionId: string;
  ref: string;
  topic: string | null;
  ctx: ResourcePersistenceContext;
  // FIX-682.
  /** Tenant id for namespacing the session lookup. */
  tenantId?: string;
  /** Session the route guard checked (`RouteAuthResult.session`). */
  checkedSession?: SessionRecord | null;
}): Promise<DebugContentResult> {
  const { sessionId, ref, topic, ctx, tenantId } = opts;
  const session = await loadCheckedSession(
    ctx.stores.session,
    sessionId,
    tenantId,
    opts.checkedSession
  );
  if (!session) return { ok: false, kind: "session_not_found" };
  const owner = resolveRecordOwner(ctx.registry, session);
  if (!owner.ok) return { ok: false, kind: "session_not_found" };
  const flow = owner.flow;

  const groups = groupResources(flow as ResourceFlowLike);
  const group = groups.find((g) => g.aliases.includes(ref));
  if (!group) return { ok: false, kind: "resource_not_found" };
  const isColl = isCollectionConfig(group.config);
  if (topic === null && isColl) return { ok: false, kind: "is_collection" };
  if (topic !== null && !isColl) return { ok: false, kind: "not_collection" };

  const persisted = await getPersistedData(
    ctx,
    flow as ResourceOwnerFlow,
    sessionId,
    group.scope,
    tenantId,
    session
  );
  if (!persisted) return { ok: false, kind: "content_not_found" };

  // For collections the storage key is pattern-derived. For single resources
  // dual-registered aliases share one slot at the group's canonical storage
  // key (FIX-591).
  if (topic !== null) {
    const config = group.config as ResourceCollectionConfig;
    const storageKey = joinPatternTopic(config.pattern, topic);
    // A topic outside what the session can list is absent, whether it misses
    // the pattern or is a row keyed to an owner the session may not read.
    if (!collectionKeyVisible(config, storageKey, session.userId)) {
      return { ok: false, kind: "content_not_found" };
    }
    return contentBody(persisted, storageKey, group.config);
  }
  return contentBody(persisted, group.storageKey, group.config);
}

/** Content rows after {@link splitStoredContent}: the text each holds, or the file each names. */
type StoredContent = ReturnType<typeof splitStoredContent>;

/** A key's content as the panels list it: whether there is any, its size and its type. A file's are its own. */
function contentSummary(
  persisted: StoredContent | null,
  storageKey: string,
  config: Parameters<typeof deriveContentType>[0]
): { hasContent: boolean; contentByteLength: number | undefined; contentType: string | undefined } {
  const file = persisted?.files[storageKey];
  if (file !== undefined) return { hasContent: true, contentByteLength: file.size, contentType: file.mediaType };
  const text = persisted?.content[storageKey];
  if (text === undefined) return { hasContent: false, contentByteLength: undefined, contentType: undefined };
  return { hasContent: true, contentByteLength: Buffer.byteLength(text, "utf-8"), contentType: deriveContentType(config) };
}

/** A key's content as the panels show it: its text, or one line naming the file it is. */
export function contentBody(
  persisted: StoredContent,
  storageKey: string,
  config: Parameters<typeof deriveContentType>[0]
): DebugContentResult {
  const file = persisted.files[storageKey];
  if (file !== undefined) return { ok: true, body: describeContentFile(file), contentType: "text/plain" };
  const body = persisted.content[storageKey];
  if (body === undefined) return { ok: false, kind: "content_not_found" };
  return { ok: true, body, contentType: deriveContentType(config) };
}

/** Compose a full collection storage key from pattern prefix + bare topic. */
function joinPatternTopic(pattern: string, topic: string): string {
  const prefix = getPatternPrefix(pattern);
  return prefix.length === 0 ? topic : `${prefix}/${topic}`;
}

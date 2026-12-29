/**
 * Resource lookup, persistence, and rendering helpers shared between the
 * built-in HTTP route handlers and sibling-package transport adapters
 * (e.g. `@flow-state-dev/mcp`).
 *
 * Extracted from `routes/resource-routes.ts` so adapters that need to
 * answer "what resources does this flow expose, and what is their content
 * right now?" do not have to reimplement scope resolution and the
 * content-store/record merge.
 *
 * These helpers are exported from `@flow-state-dev/engine/internal`, for
 * FSD's own packages: they are deliberately not part of the public API.
 */
import { isValidOrgId } from "@flow-state-dev/core";
import type { ResourceFileInfo } from "@flow-state-dev/core/internal";
import { requireAttributedOrg } from "../context/org-attribution";
import type {
  ProjectedResourceCollectionConfig,
  ProjectedResourceContext,
  JsonObject,
  ResourceCollectionConfig,
  ResourceConfig,
  ResourceFile
} from "@flow-state-dev/core/types";
import { isProjectedResourceCollection, readProjectedRecord } from "@flow-state-dev/core/types";
import type { FlowRegistry } from "../registry/flow-registry";
import type { SessionRecord, StorageScopeType, StoreRegistry } from "../stores/types";
import { toBareStates } from "../stores/resource-state-views";
import {
  mergeScopeReads,
  resolveSessionStorageKey,
  resourceScopeIds,
  tenantMatches,
  toIsolationFlow
} from "../stores/scope-keys";
import { isResourceConfig } from "../routes/route-utils";
import { isCollectionConfig } from "./is-collection-config";
import { resourceStorageKeys } from "./storage-keys";
import { readSessionScopeWithLineage, sessionKeyScopeId, sessionStorageScope } from "./lineage-scope";
import { readContentFile, contentForIncarnation, splitStoredContent } from "./resource-content";
import {
  isResourceTemplate,
  parseResourceTemplate,
  renderResourceTemplate,
} from "@flow-state-dev/core/resource-template";

/** Storage scope a resource lookup resolves to. */
export type ResolvedResourceScope = "session" | "user" | "org";

/**
 * Minimal flow shape the **metadata** helpers consume — resource lookup,
 * grouping, exposure. Accepts any object with `kind`, `resources`, and the
 * user/org isolation flags; covers both `FlowInstance` and `FlowType`.
 *
 * Deliberately does NOT carry the instance `id`: these helpers answer "what
 * does this definition declare", which is the same answer for every copy.
 * Anything that touches storage takes {@link ResourceOwnerFlow} instead.
 */
export type ResourceFlowLike = {
  kind: string;
  resources?: unknown;
  isolateUserState?: boolean;
  isolateOrgState?: boolean;
};

// FIX-1323.
/**
 * The flow shape a **persisted** read consumes: the resolved owning instance,
 * `id` included. Storage buckets key off the instance, so a caller
 * that reached a persisted read holding only a kind has lost the one fact that
 * decides which copy's data it is about — the type is what stops that, rather
 * than a comment asking callers to remember. Every caller already resolves the
 * owner through `resolveOwnerFlow` / `resolveRecordOwner` before reading.
 */
export type ResourceOwnerFlow = ResourceFlowLike & { id: string };

/** One scope's stored resources: each key's state, its text content, and, when its content is a file, that file's kind. */
export type PersistedScope = {
  resources: Record<string, JsonObject>;
  content: Record<string, string>;
  files: Record<string, ResourceFileInfo>;
};

/** Context required for persisted-data lookups (mirrors what the route handlers carry). */
export type ResourcePersistenceContext = {
  registry: FlowRegistry;
  stores: StoreRegistry;
};

export { isCollectionConfig } from "./is-collection-config";

// FIX-858; BP-031.
/**
 * Build the trusted {@link ProjectedResourceContext} for a client-route
 * read of a projected collection. Every field is derived from the loaded session
 * record — never from caller input: `userId`/`orgId`/`tenantId`/
 * `flowKind` come off the session, and `scopeId` is the resolved
 * sessionId / userId / orgId for the collection's scope (the raw sessionId, not
 * the tenant-namespaced storage key).
 */
export function buildProjectedResourceContextFromSession(
  session: { userId: string; orgId?: string; tenantId?: string; flowKind: string },
  scope: ResolvedResourceScope,
  sessionId: string,
  signal?: AbortSignal
): ProjectedResourceContext {
  // An org-scoped read against a session with no organization used to fall back
  // to the empty string as its scope id — which is a real, writable bucket that
  // EVERY unattributed session shared, so one org's projected resource content
  // was visible to the next (FIX-1442). There is no correct id to substitute
  // here, so there is no fallback: the read is refused. The management routes
  // refuse such a session before reaching this, and this is the invariant that
  // keeps a future caller from reintroducing the shared bucket.
  const orgId =
    scope === "org" ? requireAttributedOrg(session, "reading an org-scoped resource") : session.orgId;
  const scopeId =
    scope === "session" ? sessionId : scope === "user" ? session.userId : (orgId as string);
  return {
    scope,
    scopeId,
    userId: session.userId,
    orgId: session.orgId,
    tenantId: session.tenantId,
    flowKind: session.flowKind,
    signal,
  };
}

/**
 * Resolve one projected-collection instance's state through its `read` backing
 * for a client route, validated through `stateSchema`. Returns `undefined` when
 * the app has no such record (route surfaces 200 + null). `key` is the within-
 * scope row key (bare topic or full storage key — the app resolves it).
 */
export async function readExternalCollectionState(
  config: ResourceCollectionConfig,
  key: string,
  ctx: ProjectedResourceContext
): Promise<JsonObject | undefined> {
  if (!isProjectedResourceCollection(config)) return undefined;
  // The org-binding trust guard (BP-031) lives in `readProjectedRecord`, so every
  // read path — this route helper, the registry handle, the scope `client.data`
  // handle — gets it without a per-caller check.
  const record = await readProjectedRecord(
    config as unknown as ProjectedResourceCollectionConfig,
    key,
    ctx
  );
  return record as JsonObject | undefined;
}

/**
 * Look up a resource by accessor key on a flow. Returns the config and
 * its intrinsic scope, or `undefined` if the key is missing or points
 * at something that isn't a resource. Mirrors the original
 * `resource-routes.ts` helper exactly so behavior is preserved.
 */
export function findResourceConfig(
  flow: ResourceFlowLike,
  ref: string
):
  | {
      config: ResourceConfig | ResourceCollectionConfig;
      scope: ResolvedResourceScope;
      /** Canonical storage key — equals `ref` for non-aliased single resources. */
      storageKey: string;
    }
  | undefined {
  const resources = flow.resources;
  if (resources === undefined || typeof resources !== "object" || resources === null) {
    return undefined;
  }
  const config = (resources as Record<string, unknown>)[ref];
  if (config === undefined) return undefined;
  if (!isResourceConfig(config) && !isCollectionConfig(config)) return undefined;
  const scope = (config as { scope?: string }).scope;
  if (scope !== "session" && scope !== "user" && scope !== "org") return undefined;
  // Resolve the persisted storage key for this accessor — aliases that share
  // a `DefinedResource` reference collapse to a single slot (FIX-591).
  const allKeys = resourceStorageKeys(resources as Record<string, unknown>);
  const storageKey = allKeys[ref] ?? ref;
  return { config, scope, storageKey };
}

// FIX-689; FIX-347; FIX-735.
/**
 * Read the persisted resource state and content for a given scope of a
 * session. Resource state lives in the ResourceStateStore and
 * content in the ContentStore — both keyed per-resource, separate
 * from the scope record.
 *
 * Returns `undefined` only when the session is missing (or, for org scope,
 * the session has no org binding). The read is NOT gated on the scope record
 * existing: under per-resource isolation a shared resource lives at
 * the bare identity id, which may differ from the (flow-flag) scope-record
 * key — gating on the record would hide cross-flow shared data. A scope with
 * nothing written simply reads as empty.
 *
 * @param checked The session the caller already read and checked for this
 * request. When given, the buckets come from it and the session is not read
 * again: a second read by id can find another session that took the id since,
 * and would serve that session's user and org rows.
 */
export async function getPersistedData(
  ctx: ResourcePersistenceContext,
  flow: ResourceOwnerFlow,
  sessionId: string,
  scope: ResolvedResourceScope,
  tenantId?: string,
  checked?: SessionRecord
): Promise<PersistedScope | undefined> {
  // Namespace the session lookup by tenant (FIX-682); `session.id` then carries
  // the namespaced key so the session-scope content/state reads below are
  // tenant-isolated. `undefined` tenant → bare key (single-tenant, unchanged).
  const session =
    checked ?? (await ctx.stores.session.get(resolveSessionStorageKey(sessionId, tenantId)));
  if (!session) return undefined;
  // Tenant binding: the `${tenantId}:${sessionId}` key is ambiguous when the
  // caller controls `sessionId`, so reject a record whose stored tenant differs
  // from the request's — a key collision must never read across tenants.
  if (!tenantMatches(session.tenantId, tenantId)) return undefined;

  const storedContent = contentForIncarnation(ctx.stores.content, () => session.incarnationToken);
  if (scope === "session") {
    // FIX-1068: a resource declared `sharedToLineage` lives at the lineage
    // root, so the scope this session reads is its own rows with the shared
    // keys taken from there — the same view execution resolves.
    const [resources, content] = await Promise.all([
      readSessionScopeWithLineage(session, flow.resources, tenantId, (scopeType, scopeId) =>
        ctx.stores.resourceState.getAll(scopeType, scopeId).then(toBareStates)
      ),
      readSessionScopeWithLineage(session, flow.resources, tenantId, (scopeType, scopeId) =>
        storedContent.getAll(scopeType, scopeId)
      )
    ]);
    return { resources, ...splitStoredContent(content) };
  }

  if (scope === "user") {
    // FIX-735: read resources by per-resource isolation bucket (the user's
    // cell when shared, plus the resolved owning instance when isolated,
    // FIX-1323), keyed off the identity, not the scope record. The cell is
    // the user's in the session's stored org (FIX-1790) — the cell its runs
    // wrote. A session with no org reads no user data: there is no cell to
    // name, and the cross-org one is never the answer.
    // Read every bucket the flow declares and merge; the snapshot/clientData
    // builders filter to declared configs, so other flows' shared rows in the
    // cell never surface.
    if (!isValidOrgId(session.orgId)) return undefined;
    const scopeIds = resourceScopeIds(
      { userId: session.userId, orgId: session.orgId },
      toIsolationFlow(flow),
      "user"
    );
    const [resources, content] = await Promise.all([
      mergeScopeReads(
        scopeIds.map((id) => ctx.stores.resourceState.getAll("user", id).then(toBareStates))
      ),
      mergeScopeReads(scopeIds.map((id) => storedContent.getAll("user", id)))
    ]);
    return { resources, ...splitStoredContent(content) };
  }

  // org
  if (!session.orgId) return undefined;
  const scopeIds = resourceScopeIds(
    { userId: session.userId, orgId: session.orgId },
    toIsolationFlow(flow),
    "org"
  );
  const [resources, content] = await Promise.all([
    mergeScopeReads(
      scopeIds.map((id) => ctx.stores.resourceState.getAll("org", id).then(toBareStates))
    ),
    mergeScopeReads(scopeIds.map((id) => storedContent.getAll("org", id)))
  ]);
  return { resources, ...splitStoredContent(content) };
}

/**
 * The file one stored resource's content is, read by its key alone, or
 * `undefined` when it is text, there is none, or an entry of that key is gone.
 * Reads the address the resource's other routes read and write: the lineage's
 * for a shared session key, and each bucket a user or org key can be in, the
 * one {@link getPersistedData} answers with first.
 */
export async function readPersistedFile(
  ctx: ResourcePersistenceContext,
  flow: ResourceOwnerFlow,
  session: SessionRecord,
  target: { scope: ResolvedResourceScope; storageKey: string; tenantId: string | undefined; entry: boolean }
): Promise<ResourceFile | undefined> {
  const { scope, storageKey, entry } = target;
  const buckets: Array<{ scopeType: StorageScopeType; scopeId: string }> = [];
  if (scope === "session") {
    const scopeId = sessionKeyScopeId(session, flow.resources, storageKey, target.tenantId);
    buckets.push({ scopeType: sessionStorageScope(session, scopeId), scopeId });
  } else {
    if (!isValidOrgId(session.orgId)) return undefined;
    const scopeIds = resourceScopeIds({ userId: session.userId, orgId: session.orgId }, toIsolationFlow(flow), scope);
    buckets.push(...[...scopeIds].reverse().map((scopeId) => ({ scopeType: scope, scopeId })));
  }
  for (const { scopeType, scopeId } of buckets) {
    if (entry && (await ctx.stores.resourceState.get(scopeType, scopeId, storageKey)) === undefined) continue;
    const file = await readContentFile(ctx.stores, { scopeType, scopeId, key: storageKey, incarnation: session.incarnationToken });
    if (file !== undefined) return file;
  }
  return undefined;
}

/**
 * Render a resource's content via its config-supplied `render` hook,
 * falling back to the raw stored string when no hook is configured.
 * Returns `null` when there is no raw content to render.
 */
export async function renderContent(
  config: ResourceConfig | ResourceCollectionConfig,
  rawContent: string | undefined,
  state: JsonObject,
  templateRaw?: string
): Promise<string | null> {
  if ("contentTemplate" in config && isResourceTemplate(config.contentTemplate)) {
    return renderResourceTemplate(config.contentTemplate, state);
  }
  if ("contentTemplateRef" in config && config.contentTemplateRef !== undefined) {
    const raw = templateRaw;
    if (raw === undefined || raw === null) return null;
    const template = parseResourceTemplate(raw);
    return renderResourceTemplate(template, state);
  }
  if (rawContent === undefined) return null;
  if ("render" in config && typeof config.render === "function") {
    return config.render(rawContent, state);
  }
  return rawContent;
}

/** Shape returned for each entry surfaced by `listExposedResources`. */
export type ExposedResourceEntry = {
  ref: string;
  scope: ResolvedResourceScope;
  /** Canonical URI used by sibling adapters (e.g. MCP's `flow://` scheme). */
  uri: string;
  name: string;
  description?: string;
  mimeType: string;
};

// FIX-22.
/**
 * Enumerate the resources a flow exposes to external transports — i.e.
 * resources whose `client.content.read` is `true`.
 *
 * The MCP server's v1 ships with no general "flow scope" concept
 * in the resource model (resources are session/user/org). The MCP
 * adapter consumes this helper today; until the resource model grows a
 * truly flow-bound scope, this returns an empty list — sibling code
 * paths still wire up correctly without behavior surprises.
 */
export async function listExposedResources(
  _flow: ResourceFlowLike,
  _ctx: ResourcePersistenceContext
): Promise<ExposedResourceEntry[]> {
  return [];
}

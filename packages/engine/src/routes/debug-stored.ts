/**
 * Debug reads of everything stored for a caller at user and org scope, with no
 * session: which resources the running flows declare, how much each holds, the
 * records of one, and the records nothing declares any more.
 *
 * The session debug reads (`debug-routes.ts`) show what one session's flow
 * declares. These span every flow, behind the same gate, and keep the same two
 * fences: `secret` fields never leave the server, and a row keyed to another
 * user is absent.
 *
 * Each flow's cells are the ones that flow's own sign-in gives this request
 * (`resolveFlowCaller`); a flow that refuses the caller, or is pinned to
 * someone else, shows nothing.
 */
import type {
  FlowInstance,
  JsonObject,
  ResourceCollectionConfig,
  ResourceConfig
} from "@flow-state-dev/core/types";
import { extractBareTopic, isProjectedResourceCollection } from "@flow-state-dev/core/types";
import { omitSecretFields } from "@flow-state-dev/core/helpers";
import type {
  DebugStoredResource,
  DebugStoredResourcesResponse,
  DebugUndeclaredRecord
} from "@flow-state-dev/contracts/types/debug-resources";
import type { FlowRegistry } from "../registry/flow-registry";
import { isCollectionConfig } from "../resources/is-collection-config";
import { ownerKeyMaySeed } from "../resources/owner-private";
import { resolveFlowCaller, type AddressCaller, type AddressScope } from "../resources/scope-address";
import { resourceStorageKeys } from "../resources/storage-keys";
import { resolveResourceIsolation, resolveResourceScopeId } from "../stores/scope-keys";
import { toBareStates } from "../stores/resource-state-views";
import type { StoreRegistry } from "../stores/types";
import type { InboundTransportHost, PrincipalResolver } from "../transports/types";
import { assertDebugAllowed, type ResolvedDebugConfig } from "./debug-routes";
import {
  clampLimit,
  collectionKeyVisible,
  decodeCursor,
  deriveContentType,
  describePermissions,
  pageDebugRecords
} from "./debug-snapshot";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import { getString, isResourceConfig, jsonResponse } from "./route-utils";

type StoredContext = {
  host: InboundTransportHost;
  registry: FlowRegistry;
  stores: StoreRegistry;
  hostResolver: PrincipalResolver;
  debug: ResolvedDebugConfig;
};

/** One flow's declaration of a user or org resource, and the cell it keeps this caller's rows in. */
type Declaration = {
  flow: FlowInstance;
  ref: string;
  config: ResourceConfig | ResourceCollectionConfig;
  scope: AddressScope;
  /** A single resource's storage key, or a collection's pattern. */
  key: string;
  isolated: boolean;
  cellId: string;
  userId: string;
};

/** What one cell holds. */
type Cell = { resources: Record<string, JsonObject>; content: Record<string, string> };

/** The caller at `flow`'s own door, or `undefined` when it refuses them. */
async function callerAt(request: Request, flow: FlowInstance, action: string, ctx: StoredContext): Promise<AddressCaller | undefined> {
  const caller = await resolveFlowCaller({
    ...ctx,
    request,
    flow,
    action,
    claimedUserId: getString(new URL(request.url).searchParams.get("userId"))
  });
  return "refused" in caller ? undefined : caller;
}

/** Every user and org resource `flow` declares, one per definition under its first name. */
function declarationsOf(flow: FlowInstance, caller: AddressCaller): Declaration[] {
  const resources = flow.resources as Record<string, unknown> | undefined;
  if (resources === undefined) return [];
  const storageKeys = resourceStorageKeys(resources);
  const seen = new Set<unknown>();
  const found: Declaration[] = [];
  for (const [ref, config] of Object.entries(resources)) {
    if (!isCollectionConfig(config) && !isResourceConfig(config)) continue;
    if ((config.scope !== "user" && config.scope !== "org") || seen.has(config)) continue;
    seen.add(config);
    const scope = config.scope;
    const isolated = resolveResourceIsolation(config.flowIsolation, flow, scope);
    found.push({
      flow,
      ref,
      config,
      scope,
      key: isCollectionConfig(config) ? config.pattern : (storageKeys[ref] ?? ref),
      isolated,
      cellId: resolveResourceScopeId(caller, flow, scope, isolated),
      userId: caller.userId
    });
  }
  return found;
}

async function readCell(stores: StoreRegistry, scope: AddressScope, cellId: string): Promise<Cell> {
  const [resources, content] = await Promise.all([
    stores.resourceState.getAll(scope, cellId).then(toBareStates),
    stores.content.getAll(scope, cellId)
  ]);
  return { resources, content };
}

/** The keys of the records a cell holds: a state, some content, or both. */
function recordKeys(cell: Cell): string[] {
  return [...new Set([...Object.keys(cell.resources), ...Object.keys(cell.content)])];
}

/** The records of `cell` that belong to `declared` and that its user may see. */
function keysOf(declared: Declaration, cell: Cell): string[] {
  const { config, key, userId } = declared;
  if (isProjectedResourceCollection(config)) return [];
  if (isCollectionConfig(config)) return recordKeys(cell).filter((stored) => collectionKeyVisible(config, stored, userId));
  return key in cell.resources || key in cell.content ? [key] : [];
}

function sizeOf(state: JsonObject | undefined, content: string | undefined): number {
  return (
    (state === undefined ? 0 : Buffer.byteLength(JSON.stringify(state), "utf-8")) +
    (content === undefined ? 0 : Buffer.byteLength(content, "utf-8"))
  );
}

function matchesDeclared(declared: Declaration, storageKey: string): boolean {
  return isCollectionConfig(declared.config)
    ? !isProjectedResourceCollection(declared.config) && collectionKeyVisible(declared.config, storageKey, declared.userId)
    : declared.key === storageKey;
}

/** `GET /debug/resources`: every user and org resource the caller has here, by size and count, no values. */
export async function handleDebugListStored(request: Request, ctx: StoredContext): Promise<Response> {
  const denied = assertDebugAllowed(request, ctx.debug);
  if (denied !== null) return denied;

  const declared: Declaration[] = [];
  /** Every cell in play, the shared ones included even when no running flow declares anything in them. */
  const cells = new Map<string, { scope: AddressScope; cellId: string; userId: string }>();
  const cellKey = (scope: AddressScope, cellId: string) => `${scope}\0${cellId}`;
  for (const flow of ctx.registry.list()) {
    const caller = await callerAt(request, flow, "debug_list_stored", ctx);
    if (caller === undefined) continue;
    for (const scope of ["user", "org"] as const) {
      const cellId = resolveResourceScopeId(caller, flow, scope, false);
      cells.set(cellKey(scope, cellId), { scope, cellId, userId: caller.userId });
    }
    for (const entry of declarationsOf(flow, caller)) {
      declared.push(entry);
      cells.set(cellKey(entry.scope, entry.cellId), { scope: entry.scope, cellId: entry.cellId, userId: entry.userId });
    }
  }

  const held = new Map(
    await Promise.all(
      [...cells].map(async ([at, cell]) => [at, await readCell(ctx.stores, cell.scope, cell.cellId)] as const)
    )
  );

  // Flows that share a stored resource are one entry, addressed through the first.
  const entries = new Map<string, DebugStoredResource>();
  for (const one of declared) {
    const at = JSON.stringify([one.scope, one.cellId, isCollectionConfig(one.config), one.key]);
    const known = entries.get(at);
    if (known !== undefined) {
      if (!known.declaredBy.includes(one.flow.id)) known.declaredBy.push(one.flow.id);
      continue;
    }
    const cell = held.get(cellKey(one.scope, one.cellId))!;
    const keys = keysOf(one, cell);
    entries.set(at, {
      flow: one.flow.id,
      ref: one.ref,
      scope: one.scope,
      key: one.key,
      isCollection: isCollectionConfig(one.config),
      declaredBy: [one.flow.id],
      isolated: one.isolated,
      ...(isProjectedResourceCollection(one.config) ? { projected: true as const } : {}),
      recordCount: keys.length,
      bytes: keys.reduce((sum, key) => {
        const state = cell.resources[key];
        return sum + sizeOf(state === undefined ? undefined : omitSecretFields(one.config, state), cell.content[key]);
      }, 0),
      secret: [...(one.config.secret ?? [])],
      ...describePermissions(one.config)
    });
  }

  const undeclared: DebugUndeclaredRecord[] = [];
  for (const [at, cell] of cells) {
    const here = declared.filter((one) => one.scope === cell.scope && one.cellId === cell.cellId);
    const { resources, content } = held.get(at)!;
    for (const storageKey of recordKeys({ resources, content })) {
      if (here.some((one) => matchesDeclared(one, storageKey))) continue;
      // Another user's row: absent, as every read has it.
      if (!ownerKeyMaySeed(storageKey, cell.userId)) continue;
      undeclared.push({ scope: cell.scope, storageKey, bytes: sizeOf(resources[storageKey], content[storageKey]) });
    }
  }
  undeclared.sort((a, b) => (a.scope === b.scope ? (a.storageKey < b.storageKey ? -1 : 1) : a.scope < b.scope ? 1 : -1));

  const body: DebugStoredResourcesResponse = {
    generatedAt: new Date().toISOString(),
    resources: [...entries.values()],
    undeclared: undeclared.slice(0, ctx.debug.countLimit),
    undeclaredCount: undeclared.length
  };
  return jsonResponse(200, body);
}

/** The declaration a `flow` and `ref` name for this caller, or `undefined`: unknown and refused read alike. */
async function addressed(
  request: Request,
  route: { kind: string; flowKind: string; ref: string },
  ctx: StoredContext
): Promise<Declaration | undefined> {
  const flow = ctx.registry.list().find((one) => one.id === route.flowKind);
  if (flow === undefined) return undefined;
  const caller = await callerAt(request, flow, route.kind, ctx);
  if (caller === undefined) return undefined;
  const config = (flow.resources as Record<string, unknown> | undefined)?.[route.ref];
  return config === undefined ? undefined : declarationsOf(flow, caller).find((one) => one.config === config);
}

/**
 * `GET /debug/resources/:flow/:ref/items?limit=&cursor=&topic=`: a page of one
 * resource's records, in key order. `topic` keeps the records whose name
 * contains it, in any case. A single resource is a page of one, or of none
 * before anything is stored.
 */
export async function handleDebugListStoredRecords(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "debug_list_stored_records" }>,
  ctx: StoredContext
): Promise<Response> {
  const denied = assertDebugAllowed(request, ctx.debug);
  if (denied !== null) return denied;
  const params = new URL(request.url).searchParams;
  const limitParam = params.get("limit");
  const limit = clampLimit(limitParam === null ? null : Number(limitParam));
  if (limit === null) return jsonResponse(400, { error: "bad_request", details: "invalid_limit" });
  const after = decodeCursor(params.get("cursor"));
  if (after === undefined) return jsonResponse(400, { error: "bad_request", details: "invalid_cursor" });

  const found = await addressed(request, route, ctx);
  if (found === undefined) return jsonResponse(404, { error: "resource_not_found", ref: route.ref });
  const { config } = found;
  const persisted = await readCell(ctx.stores, found.scope, found.cellId);
  const wanted = (params.get("topic") ?? "").toLowerCase();
  const page = pageDebugRecords({
    config,
    keys: keysOf(found, persisted),
    persisted,
    topicOf: (storageKey) => (isCollectionConfig(config) ? extractBareTopic(config.pattern, storageKey) : storageKey),
    matches: (topic) => topic.toLowerCase().includes(wanted),
    limit,
    after
  });
  return jsonResponse(200, page);
}

/** `GET /debug/resources/:flow/:ref/content?key=`: the text of the record stored at `key`. */
export async function handleDebugGetStoredContent(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "debug_get_stored_content" }>,
  ctx: StoredContext
): Promise<Response> {
  const denied = assertDebugAllowed(request, ctx.debug);
  if (denied !== null) return denied;
  const key = new URL(request.url).searchParams.get("key");
  if (key === null) return jsonResponse(400, { error: "bad_request", details: "key is required" });
  const found = await addressed(request, route, ctx);
  if (found === undefined) return jsonResponse(404, { error: "resource_not_found", ref: route.ref });
  const body = matchesDeclared(found, key) ? await ctx.stores.content.get(found.scope, found.cellId, key) : undefined;
  if (body === undefined) return jsonResponse(404, { error: "content_not_found", ref: route.ref });
  return new Response(body, {
    status: 200,
    headers: { "content-type": `${deriveContentType(found.config)}; charset=utf-8` }
  });
}

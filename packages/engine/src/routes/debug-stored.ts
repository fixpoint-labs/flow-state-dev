/**
 * Debug reads of everything stored for a caller at user and org scope, with no
 * session: which resources the running flows declare, how much each holds, the
 * records of one, one record's value, and the records nothing declares any more.
 *
 * Both listings read keys and sizes and no value (`storedSizes`), so they stay
 * quick over a store of any size; a value is read one record at a time.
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
  ResourceCollectionConfig,
  ResourceConfig
} from "@flow-state-dev/core/types";
import { extractBareTopic, getPatternPrefix, isProjectedResourceCollection, matchesPattern } from "@flow-state-dev/core/types";
import type {
  DebugStoredRecordsResponse,
  DebugStoredResource,
  DebugStoredResourcesResponse,
  DebugUndeclaredRecord
} from "@flow-state-dev/contracts/types/debug-resources";
import type { FlowRegistry } from "../registry/flow-registry";
import { isCollectionConfig } from "../resources/is-collection-config";
import { ownerKeyMaySeed } from "../resources/owner-private";
import { splitStoredContent } from "../resources/resource-content";
import { resolveFlowCaller, type AddressCaller, type AddressScope } from "../resources/scope-address";
import { resolveResourceIsolation, resolveResourceScopeId } from "../stores/scope-keys";
import { storedSizes } from "../stores/stored-sizes";
import type { StoreRegistry } from "../stores/types";
import type { InboundTransportHost, PrincipalResolver } from "../transports/types";
import { assertDebugAllowed, type ResolvedDebugConfig } from "./debug-routes";
import {
  clampLimit,
  collectionKeyVisible,
  contentBody,
  decodeCursor,
  describeDebugRecord,
  describePermissions,
  groupResources,
  pageDebugKeys,
  type ResourceGroup
} from "./debug-snapshot";
import type { ParsedFlowRoute } from "./parseFlowRoute";
import { getString, jsonResponse } from "./route-utils";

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
  /** The start every one of its records' keys shares: rules most of a large cell out before the pattern is tried. */
  prefix: string;
  isolated: boolean;
  cellId: string;
  userId: string;
};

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
  return groupResources(flow).flatMap(({ config, aliases, scope, storageKey }) => {
    if (scope === "session") return [];
    const isolated = resolveResourceIsolation(config.flowIsolation, flow, scope);
    return {
      flow,
      ref: aliases[0]!,
      config,
      scope,
      key: isCollectionConfig(config) ? config.pattern : storageKey,
      prefix: isCollectionConfig(config) ? getPatternPrefix(config.pattern) : storageKey,
      isolated,
      cellId: resolveResourceScopeId(caller, flow, scope, isolated),
      userId: caller.userId
    };
  });
}

/** Whether the record at `storageKey` belongs to `declared` and its user may see it. */
function belongsTo(declared: Declaration, storageKey: string): boolean {
  const { config, key, prefix, userId } = declared;
  if (!storageKey.startsWith(prefix) || isProjectedResourceCollection(config)) return false;
  return isCollectionConfig(config) ? collectionKeyVisible(config, storageKey, userId) : key === storageKey;
}

/** Whether a definition covers `storageKey`, whoever asks. */
const holdsKey = ({ config, storageKey: own }: ResourceGroup, storageKey: string): boolean =>
  isCollectionConfig(config) ? matchesPattern(config.pattern, storageKey) : own === storageKey;

/** One stored content row as text or a file, so a file's stored reference is never shown as text. */
const split = (key: string, raw: string | undefined) => splitStoredContent(raw === undefined ? {} : { [key]: raw });

const topicOf = ({ config }: Declaration, storageKey: string): string =>
  isCollectionConfig(config) ? extractBareTopic(config.pattern, storageKey) : storageKey;

/** `GET /debug/resources`: every user and org resource the caller has here, by size and count, no values. */
export async function handleDebugListStored(request: Request, ctx: StoredContext): Promise<Response> {
  const denied = assertDebugAllowed(request, ctx.debug);
  if (denied !== null) return denied;

  const declared: Declaration[] = [];
  /** What the flows that refuse this caller declare: neither shown nor taken for a leftover. */
  const refused: ResourceGroup[] = [];
  /** Every cell in play, the shared ones included even when no running flow declares anything in them. */
  const cells = new Map<string, { scope: AddressScope; cellId: string; userId: string }>();
  const cellKey = (scope: AddressScope, cellId: string) => `${scope}\0${cellId}`;
  for (const flow of ctx.registry.list()) {
    const caller = await callerAt(request, flow, "debug_list_stored", ctx);
    if (caller === undefined) {
      refused.push(...groupResources(flow));
      continue;
    }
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
      [...cells].map(async ([at, cell]) => [at, await storedSizes(ctx.stores, cell.scope, cell.cellId)] as const)
    )
  );

  // Flows that share a stored resource are one entry, addressed through the first.
  const entries = new Map<string, DebugStoredResource>();
  /** The keys the entries count, by cell. */
  const counted = new Map([...cells.keys()].map((at) => [at, new Set<string>()]));
  for (const one of declared) {
    const at = JSON.stringify([one.scope, one.cellId, isCollectionConfig(one.config), one.key]);
    const known = entries.get(at);
    if (known !== undefined) {
      if (!known.declaredBy.includes(one.flow.id)) known.declaredBy.push(one.flow.id);
      if (one.config.userVisible !== true) known.userVisible = false;
      continue;
    }
    const cell = cellKey(one.scope, one.cellId);
    const stored = [...held.get(cell)!].filter(([key]) => belongsTo(one, key));
    for (const [key] of stored) counted.get(cell)!.add(key);
    entries.set(at, {
      flow: one.flow.id,
      ref: one.ref,
      scope: one.scope,
      key: one.key,
      isCollection: isCollectionConfig(one.config),
      declaredBy: [one.flow.id],
      isolated: one.isolated,
      ...(isProjectedResourceCollection(one.config) ? { projected: true as const } : {}),
      recordCount: stored.length,
      bytes: stored.reduce((sum, [, bytes]) => sum + bytes, 0),
      secret: [...(one.config.secret ?? [])],
      userVisible: one.config.userVisible === true,
      ...describePermissions(one.config)
    });
  }

  const undeclared: DebugUndeclaredRecord[] = [];
  for (const [at, cell] of cells) {
    const here = declared.filter((one) => one.scope === cell.scope && one.cellId === cell.cellId);
    for (const [storageKey, bytes] of held.get(at)!) {
      if (counted.get(at)!.has(storageKey) || here.some((one) => belongsTo(one, storageKey))) continue;
      if (refused.some((one) => one.scope === cell.scope && holdsKey(one, storageKey))) continue;
      // Another user's row: absent, as every read has it.
      if (!ownerKeyMaySeed(storageKey, cell.userId)) continue;
      undeclared.push({ scope: cell.scope, storageKey, bytes });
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
 * resource's records, in key order, by name and size. `topic` keeps the records whose name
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
  const sizes = await storedSizes(ctx.stores, found.scope, found.cellId, found.prefix);
  const { page, nextCursor } = pageDebugKeys({
    keys: [...sizes.keys()].filter((key) => belongsTo(found, key)),
    topicOf: (storageKey) => topicOf(found, storageKey),
    topicFilter: params.get("topic"),
    limit,
    after
  });
  const body: DebugStoredRecordsResponse = {
    items: page.map((one) => ({ ...one, bytes: sizes.get(one.storageKey)! })),
    nextCursor
  };
  return jsonResponse(200, body);
}

/** `GET /debug/resources/:flow/:ref/record?key=`: the record stored at `key`, `secret` fields left out, its text by size only. */
export async function handleDebugGetStoredRecord(
  request: Request,
  route: Extract<ParsedFlowRoute, { kind: "debug_get_stored_record" }>,
  ctx: StoredContext
): Promise<Response> {
  const denied = assertDebugAllowed(request, ctx.debug);
  if (denied !== null) return denied;
  const key = new URL(request.url).searchParams.get("key");
  if (key === null) return jsonResponse(400, { error: "bad_request", details: "key is required" });
  const found = await addressed(request, route, ctx);
  if (found === undefined) return jsonResponse(404, { error: "resource_not_found", ref: route.ref });
  const [stateEntry, content] = belongsTo(found, key)
    ? await Promise.all([
        ctx.stores.resourceState.get(found.scope, found.cellId, key),
        ctx.stores.content.get(found.scope, found.cellId, key)
      ])
    : [];
  if (stateEntry === undefined && content === undefined) return jsonResponse(404, { error: "record_not_found", ref: route.ref });
  return jsonResponse(200, describeDebugRecord(found.config, { topic: topicOf(found, key), storageKey: key }, stateEntry?.state, split(key, content)));
}

/** `GET /debug/resources/:flow/:ref/content?key=`: the text of the record stored at `key`, or one line naming the file it holds. */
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
  const stored = belongsTo(found, key) ? await ctx.stores.content.get(found.scope, found.cellId, key) : undefined;
  const content = contentBody(split(key, stored), key, found.config);
  if (!content.ok) return jsonResponse(404, { error: "content_not_found", ref: route.ref });
  return new Response(content.body, {
    status: 200,
    headers: { "content-type": `${content.contentType}; charset=utf-8` }
  });
}

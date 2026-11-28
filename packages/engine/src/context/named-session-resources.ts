/**
 * A run's reach into another session's resources, `ctx.resources.at({ session })`:
 * the admission of each named session, re-checked on every later verb, and
 * the registry over that session's resources that reads and writes them by
 * this flow's definitions, owing the wake a write starts before the write.
 *
 * Built once per run by `createExecutionContext`, which hands it the run's
 * identity and principal, its session-scoped declarations, and the code that
 * serves the run's own resources (the lazy loaders, the per-key persisters and
 * the change handler), so a named session's resources are loaded and written
 * as the run's own are. The admission itself is `./named-session`.
 */
import type { JsonObject, ProjectedResourceContext, ResourceCollectionConfig, ResourceCollectionRef, ResourceConfig, ResourceRegistry, AnyResourceRef } from "@flow-state-dev/core/types";
import { isProjectedResourceCollection, matchesPattern } from "@flow-state-dev/core/types";
import { readDeliveryOrigin } from "../execution/delivery-origin";
import { noteWakeOwed } from "../durability/request-wakes";
import type { FlowRegistry } from "../registry/flow-registry";
import { isCollectionConfig } from "../resources/is-collection-config";
import { resolveOwnershipFlag, type OwnershipBuckets } from "../resources/lineage-scope";
import { ownKeyRecord } from "../resources/own-key-record";
import { DEFAULT_STALE_SWEEP_THRESHOLD_MS } from "../runtime-config";
import { resolveLineageId, resolveSessionStorageKey, sessionIncarnation } from "../stores/scope-keys";
import type { ContentScopeType, SessionRecord, StorageScopeType, StoreRegistry } from "../stores/types";
import { admitNamedSession, fenceNamedReach, SessionNotFoundError } from "./named-session";
import type { Principal } from "./principal";
import { resolveRecordOwner } from "./record-owner";
import { createScopeResourceRegistry, type ScopeLazyLoad } from "./resource-registry";
import type { CreateExecutionContextOptions } from "./types";

/**
 * How long a wake a write from another session owes waits before its turn
 * runs: the writes that land within it fold into that one turn. The same
 * spacing a board's notice gives its filer.
 */
const NAMED_WRITE_WAKE_DUE_MS = 2_000;

/** Whether a session-scoped declaration can be reached in another session (`ctx.resources.at`, `ctx.resources.acrossSessions()`): a stored collection. */
export function isNamedReachable(config: ResourceConfig | ResourceCollectionConfig): config is ResourceCollectionConfig {
  return isCollectionConfig(config) && !isProjectedResourceCollection(config);
}

/** The session whose resources a change handler serves, when it isn't the run's own. */
export type NamedSessionTarget = {
  /** The session written, by its id. */
  readonly sessionId: string;
  /** Its owner, for a lineage-shared key's user-topic notice and its owner's change topic. */
  readonly ownerUserId: string;
  /** Its owner's organization, for its owner's change topic. */
  readonly ownerOrgId: string | undefined;
  /** Its flow instance, for its owner's change topic. */
  readonly ownerFlowId: string;
};

/**
 * Whether two reads of one session id are the same birth: by the token each
 * birth mints when both carry one, else (a record from before the token) by
 * birth time and lineage.
 */
function sameSessionIncarnation(now: SessionRecord, admitted: SessionRecord): boolean {
  if (now.incarnationToken != null && admitted.incarnationToken != null) return now.incarnationToken === admitted.incarnationToken;
  return sessionIncarnation(now) === sessionIncarnation(admitted);
}

/** Whether `now` is still the session record `admitted` was: the same incarnation, owner, org and tenant. */
function isSameSessionRecord(now: SessionRecord, admitted: SessionRecord): boolean {
  return (
    sameSessionIncarnation(now, admitted) &&
    now.userId === admitted.userId &&
    (now.orgId ?? undefined) === (admitted.orgId ?? undefined) &&
    (now.tenantId ?? undefined) === (admitted.tenantId ?? undefined)
  );
}

/**
 * One scope's resources, as a cache and an address: what the lazy loaders and
 * the per-key writers in `createExecutionContext` read and write. A run holds
 * its own session's, user's and org's (`ownCell` there), and one per session a
 * block names (`ctx.resources.at`), so a named session's resources are loaded
 * and written by the same code as the run's own.
 */
export type ResourceCell = {
  readonly scope: ContentScopeType;
  /** Namespaces the single-flight tokens, so two cells' loads never share one. */
  readonly token: string;
  readonly stateRef: { current: Record<string, JsonObject> };
  readonly contentRef: { current: Record<string, string> };
  readonly versionRef: { current: Record<string, number> };
  readonly loadedPrefixes: Set<string>;
  readonly missing: Set<string>;
  readonly deletedState: Set<string>;
  readonly deletedContent: Set<string>;
  /** The storage `scopeId` a key routes to, by the ownership rule. */
  scopeIdOf(storageKey: string): string | undefined;
  /** The scope kind a resolved address stores under. */
  storageScopeOf(scopeId: string): StorageScopeType;
};

/** The options `createScopeResourceRegistry` takes, which a named session's registry is built with. */
type ScopeRegistryOptions = Parameters<typeof createScopeResourceRegistry>[0];

/** What a run's named reach is built from: every field from the run itself, never a payload. */
export type NamedSessionAtInputs = {
  readonly options: Pick<CreateExecutionContextOptions, "tenantId" | "source" | "metadata" | "requestHost" | "effectiveRuntimeConfig">;
  readonly stores: Pick<StoreRegistry, "session" | "request" | "wakes">;
  /** The run's user and resolved organization. */
  readonly userId: string;
  readonly resolvedOrgId: string;
  /** The run's own session (`""` when it has none). */
  readonly sessionId: string;
  readonly noSession: boolean;
  /** The run's principal kind and resolver identity, as its door set them. */
  readonly runKind: Principal["kind"];
  readonly runResolvedBy: string | undefined;
  /** This flow's session-scoped declarations, by accessor, and every accessor's scope. */
  readonly sessionResourceConfigs: Record<string, ResourceConfig | ResourceCollectionConfig>;
  readonly accessorScope: Record<string, "session" | "user" | "org">;
  /** The ownership buckets a session key routes by. */
  readonly scopeBuckets: Pick<Record<ContentScopeType, OwnershipBuckets>, "session">;
  /** Whether the run is a view, which reaches no other session. */
  readonly inView: boolean;
  /** The run's own `ctx.resources`, which naming its own session answers with. */
  readonly flatResourcesRegistry: ResourceRegistry<Record<string, AnyResourceRef>>;
  /** The code that serves the run's own resources, handed a named session's cell. */
  readonly makeKeyPersisters: (
    cell: ResourceCell
  ) => Pick<ScopeRegistryOptions, "mutateResourceKey" | "deleteResourceKey" | "persistResourceContentKey" | "deleteResourceContentKey">;
  readonly makeLazyLoad: (cell: ResourceCell) => ScopeLazyLoad | undefined;
  readonly makeResourceChangeHandler: (scope: "session", named: NamedSessionTarget) => ScopeRegistryOptions["onResourceChanged"];
  readonly recordResourceLoad: NonNullable<ScopeRegistryOptions["recordResourceLoad"]>;
  readonly templateResolverRef: NonNullable<ScopeRegistryOptions["templateResolverRef"]>;
  readonly buildProjectedResourceContext: (scope: "session", scopeId: string) => ProjectedResourceContext;
};

/**
 * The principal a run reaches other sessions as, and the fence its reach
 * passes first: from the run itself, never a payload. Shared by
 * `ctx.resources.at` and `ctx.resources.acrossSessions()`, so the two admit
 * alike.
 */
export function namedReach(
  run: Pick<NamedSessionAtInputs, "options" | "userId" | "resolvedOrgId" | "sessionId" | "runKind" | "runResolvedBy">
): { principal: Principal; fence: { origin: ReturnType<typeof readDeliveryOrigin>; sessionId: string } } {
  const { options, userId, resolvedOrgId, sessionId, runKind, runResolvedBy } = run;
  return {
    principal: {
      userId,
      orgId: resolvedOrgId,
      ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
      kind: runKind,
      ...(runResolvedBy !== undefined ? { resolvedBy: runResolvedBy } : {})
    },
    fence: { origin: readDeliveryOrigin(options.source, options.metadata), sessionId }
  };
}

/** The session and accessor a handle `ctx.resources.at` handed out reaches. */
export type ReachedHandle = { readonly session: string; readonly accessor: string };

/** A run's named reach: `ctx.resources.at`, and which session a handle it handed out reaches. */
export type NamedSessionAt = {
  readonly at: (target: { readonly session: string }) => ResourceRegistry<Record<string, AnyResourceRef>>;
  /**
   * The session and accessor behind `handle`, when `at` handed it out in this
   * run; `undefined` for any other object. What a board notice for a row
   * written through it is published by: the named session's own topic.
   */
  readonly reachedThrough: (handle: object) => ReachedHandle | undefined;
};

/**
 * `ctx.resources.at({ session })`: another session's resources, this flow's
 * session-scoped collections there, by this flow's definitions. Each verb waits
 * on one admission per named session per run: the fence (`fenceNamedReach`),
 * then the routes' own admission fed this run's principal
 * (`admitNamedSession`). A refusal and an id no one holds answer every verb
 * alike, with {@link SessionNotFoundError}. Every later verb re-reads the
 * session record first: one deleted and taken again (another incarnation,
 * or another owner) is admitted again from scratch, never written under the
 * admission the first one earned.
 *
 * The admitted session's resources are loaded and written by the code that
 * serves the run's own (`ResourceCell`): their own cache, lazily filled, and
 * versioned writes, so two sessions writing one entry conflict as two local
 * writers do. A write
 * publishes on the named session's topics and, for a collection with a
 * `wakeEntry`, owes a wake on that session's entry before it is written.
 */
export function createNamedSessionAt(
  inputs: NamedSessionAtInputs
): NamedSessionAt {
  const {
    options,
    stores,
    userId,
    resolvedOrgId,
    sessionId,
    noSession,
    runKind,
    runResolvedBy,
    sessionResourceConfigs,
    accessorScope,
    scopeBuckets,
    flatResourcesRegistry,
    makeKeyPersisters,
    makeLazyLoad,
    makeResourceChangeHandler,
    recordResourceLoad,
    templateResolverRef,
    buildProjectedResourceContext
  } = inputs;
  const { principal: namedPrincipal, fence: namedFence } = namedReach({ options, userId, resolvedOrgId, sessionId, runKind, runResolvedBy });
  /** Every handle `at` handed out, with the session and accessor it reaches. */
  const reachedHandles = new WeakMap<object, ReachedHandle>();
  type NamedReach = { readonly record: SessionRecord; readonly registry: ResourceRegistry<Record<string, AnyResourceRef>> };
  const namedReaches = new Map<string, Promise<NamedReach | undefined>>();
  /** Admit `target` from scratch, and keep the answer for this run's later verbs. */
  const admitReach = (target: string): Promise<NamedReach | undefined> => {
    const reach = (async (): Promise<NamedReach | undefined> => {
      const flows = options.requestHost?.flows;
      if (flows === undefined || noSession) return undefined;
      const record = await admitNamedSession(
        { stores, registry: flows, hostResolver: options.effectiveRuntimeConfig?.hostResolver, principal: namedPrincipal, sessionId },
        target
      );
      return record === undefined ? undefined : { record, registry: buildNamedRegistry(target, record, flows) };
    })();
    namedReaches.set(target, reach);
    return reach;
  };
  const reachNamed = async (target: string): Promise<ResourceRegistry<Record<string, AnyResourceRef>> | undefined> => {
    const kept = namedReaches.get(target);
    if (kept === undefined) return (await admitReach(target))?.registry;
    const admitted = await kept;
    if (admitted === undefined) return undefined;
    // The record as it stands now: still the one admitted, or admitted again.
    const now = await stores.session.get(resolveSessionStorageKey(target, options.tenantId));
    if (now !== undefined && isSameSessionRecord(now, admitted.record)) return admitted.registry;
    return (await admitReach(target))?.registry;
  };
  /** The registry over `target`'s resources, admitted as `record`, whose owning flow `flows` resolves. */
  const buildNamedRegistry = (
    target: string,
    record: SessionRecord,
    flows: Pick<FlowRegistry, "get" | "list">
  ): ResourceRegistry<Record<string, AnyResourceRef>> => {
    const key = resolveSessionStorageKey(target, options.tenantId);
    const lineage = resolveLineageId({ id: key, lineageId: record.lineageId });
    const cell: ResourceCell = {
      scope: "session",
      token: `session@${key}`,
      stateRef: { current: ownKeyRecord<JsonObject>() },
      contentRef: { current: ownKeyRecord<string>() },
      versionRef: { current: ownKeyRecord<number>() },
      loadedPrefixes: new Set(),
      missing: new Set(),
      deletedState: new Set(),
      deletedContent: new Set(),
      scopeIdOf: (storageKey) => (resolveOwnershipFlag(scopeBuckets.session, storageKey) === true ? lineage : key),
      storageScopeOf: (scopeId) => (scopeId === lineage ? "lineage" : "session")
    };
    // Every collection reads through the lazy loaders: nothing of this
    // session's resources was loaded when the run started.
    const configs = ownKeyRecord<ResourceConfig | ResourceCollectionConfig>();
    for (const [accessor, config] of Object.entries(sessionResourceConfigs)) {
      if (isNamedReachable(config)) configs[accessor] = { ...config, prefetchMode: "lazy" };
    }
    // Validated at definition: no two of these overlap with different entries.
    const wakingConfigOf = (storageKey: string): (ResourceCollectionConfig & { wakeEntry: string }) | undefined =>
      Object.values(configs).find(
        (config): config is ResourceCollectionConfig & { wakeEntry: string } =>
          isCollectionConfig(config) && config.wakeEntry !== undefined && matchesPattern(config.pattern, storageKey)
      );
    const owner = resolveRecordOwner(flows, record);
    const wakes = options.requestHost?.wakes !== undefined ? stores.wakes : undefined;
    const fenceMs = options.requestHost?.staleThresholdMs ?? DEFAULT_STALE_SWEEP_THRESHOLD_MS;
    /**
     * The turn a write at `storageKey` starts there, owed before the write, so
     * no crash or store error between the two can lose it. Its `landBy` is
     * this request's lease, as every wake a request owes: a turn that runs
     * before then and finds nothing new holds the wake there in case the write
     * is still landing. An owe that fails throws, and the write never runs. A
     * write that fails after its owe leaves a turn that reads nothing new.
     *
     * @throws When the session's flow declares no internal entry by the
     *   collection's `wakeEntry`: such a wake could never be paid.
     */
    const oweTurnBeforeWrite = async (storageKey: string): Promise<void> => {
      const config = wakingConfigOf(storageKey);
      if (config === undefined) return;
      const entry = config.wakeEntry;
      if (!owner.ok || owner.flow.internal?.actions?.[entry] === undefined) {
        throw new Error(
          `Collection "${config.pattern}" wakes "${entry}" in the session it writes, but that session's flow ` +
            `"${record.flowId ?? record.flowKind}" declares no internal entry "${entry}". Declare it there, or drop the collection's wakeEntry.`
        );
      }
      if (wakes === undefined) return;
      const now = Date.now();
      const owed = await wakes.owe({
        ...(options.tenantId !== undefined && options.tenantId.length > 0 ? { tenantId: options.tenantId } : {}),
        sessionId: target,
        entry,
        flowKind: record.flowId ?? record.flowKind,
        userId: record.userId,
        orgId: record.orgId ?? resolvedOrgId,
        dueAt: now + NAMED_WRITE_WAKE_DUE_MS,
        landBy: now + fenceMs,
        ...(runResolvedBy !== undefined ? { resolvedBy: runResolvedBy } : {})
      });
      noteWakeOwed(wakes, owed.dueAt);
    };
    const persisters = makeKeyPersisters(cell);
    /**
     * Entries whose state a delete just removed and whose content it removes
     * next: a collection entry's delete is two rows, and the one debt owed
     * before the first covers both. A second owe that failed between them
     * would leave the delete half done.
     */
    const contentDeletesOwed = new Set<string>();
    return createScopeResourceRegistry({
      orgId: resolvedOrgId,
      scope: "session",
      scopeId: key,
      cellOf: (storageKey) => cell.scopeIdOf(storageKey)!,
      configs,
      readResources: () => cell.stateRef.current,
      readResourceContent: () => cell.contentRef.current,
      ...persisters,
      mutateResourceKey: async (storageKey, mutator, opts) => {
        await oweTurnBeforeWrite(storageKey);
        return persisters.mutateResourceKey(storageKey, mutator, opts);
      },
      deleteResourceKey: async (storageKey) => {
        await oweTurnBeforeWrite(storageKey);
        const deleted = await persisters.deleteResourceKey(storageKey);
        // The registry deletes the entry's content next, when it holds some.
        if (deleted && storageKey in cell.contentRef.current) contentDeletesOwed.add(storageKey);
        return deleted;
      },
      persistResourceContentKey: async (storageKey, content) => {
        await oweTurnBeforeWrite(storageKey);
        return persisters.persistResourceContentKey(storageKey, content);
      },
      deleteResourceContentKey: async (storageKey) => {
        if (!contentDeletesOwed.delete(storageKey)) await oweTurnBeforeWrite(storageKey);
        return persisters.deleteResourceContentKey(storageKey);
      },
      onResourceChanged: makeResourceChangeHandler("session", { sessionId: target, ownerUserId: record.userId, ownerOrgId: record.orgId, ownerFlowId: record.flowId ?? record.flowKind }),
      lazyLoad: makeLazyLoad(cell),
      recordResourceLoad,
      templateResolverRef,
      projectedResourceContext: buildProjectedResourceContext("session", target),
      actorUserId: userId
    });
  };
  const atSession = (target: { readonly session: string }): ResourceRegistry<Record<string, AnyResourceRef>> => {
    const named = target?.session;
    if (inputs.inView) {
      throw new Error("A view reads its own resources: `ctx.resources.at` is not available in a view.");
    }
    // Naming the run's own session answers with its own resources, through the one cache it already holds.
    if (named === sessionId) return flatResourcesRegistry;
    /** The named session's resources, or the refusal every verb shares. */
    const open = async (): Promise<ResourceRegistry<Record<string, AnyResourceRef>>> => {
      fenceNamedReach(namedFence, named);
      const reached = typeof named === "string" ? await reachNamed(named) : undefined;
      if (reached === undefined) throw new SessionNotFoundError();
      return reached;
    };
    const handles: Record<string, AnyResourceRef> = Object.create(null);
    for (const [accessor, config] of Object.entries(sessionResourceConfigs)) {
      if (accessorScope[accessor] !== "session" || !isNamedReachable(config)) continue;
      const via = async (): Promise<ResourceCollectionRef<JsonObject>> =>
        (await open())[accessor] as ResourceCollectionRef<JsonObject>;
      handles[accessor] = {
        pattern: config.pattern,
        scope: "session",
        config,
        get: async (key) => (await via()).get(key),
        getOptional: async (key) => (await via()).getOptional(key),
        create: async (key, initial, createOptions) => (await via()).create(key, initial, createOptions),
        getOrCreate: async (key, initial) => (await via()).getOrCreate(key, initial),
        upsert: async (key, update, createOnly) => (await via()).upsert(key, update, createOnly),
        list: async (prefix) => (await via()).list(prefix),
        findBy: async (index, value) => (await via()).findBy(index, value),
        delete: async (key) => (await via()).delete(key),
        count: async () => (await via()).count()
      } satisfies ResourceCollectionRef<JsonObject>;
      reachedHandles.set(handles[accessor], { session: named, accessor });
    }
    const resolve = (name: string): AnyResourceRef => {
      const handle = handles[name];
      if (handle !== undefined) return handle;
      if (accessorScope[name] === undefined) throw new Error(`Resource "${name}" is not registered`);
      throw new Error(
        `Resource "${name}" can't be reached in another session: \`ctx.resources.at\` reaches the session-scoped, stored collections`
      );
    };
    const registry = {
      ...handles,
      get: (name: string) => resolve(String(name)),
      list: () => Object.values(handles),
      at: atSession
    };
    // Any other accessor this flow declares refuses by property, as it does by name.
    for (const accessor of Object.keys(accessorScope)) {
      if (accessor in registry) continue;
      Object.defineProperty(registry, accessor, { enumerable: false, get: () => resolve(accessor) });
    }
    return registry as unknown as ResourceRegistry<Record<string, AnyResourceRef>>;
  };
  return { at: atSession, reachedThrough: (handle) => reachedHandles.get(handle) };
}

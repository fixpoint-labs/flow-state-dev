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
import type {
  JsonObject,
  NamedSessionResourceRef,
  ProjectedResourceContext,
  ResourceCollectionConfig,
  ResourceCollectionRef,
  ResourceConfig,
  ResourceRef,
  ResourceRegistry,
  AnyResourceRef
} from "@flow-state-dev/core/types";
import { isProjectedResourceCollection, matchesPattern } from "@flow-state-dev/core/types";
import { readDeliveryOrigin } from "../execution/delivery-origin";
import { noteWakeOwed } from "../durability/request-wakes";
import type { FlowRegistry } from "../registry/flow-registry";
import { isCollectionConfig } from "../resources/is-collection-config";
import { resolveOwnershipFlag, storageReachOf, type OwnershipBuckets, type StorageReach } from "../resources/lineage-scope";
import { ownKeyRecord } from "../resources/own-key-record";
import { contentTextOf } from "../resources/resource-content";
import { resourceStorageKeys } from "../resources/storage-keys";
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

/** Whether a session-scoped declaration is a stored collection: what `ctx.resources.acrossSessions()` reads across sessions. */
export function isReachableCollection(config: ResourceConfig | ResourceCollectionConfig): config is ResourceCollectionConfig {
  return isCollectionConfig(config) && !isProjectedResourceCollection(config);
}

/** Whether a session-scoped declaration can be reached in another session (`ctx.resources.at`): a stored collection or a single resource. */
function isNamedReachable(config: ResourceConfig | ResourceCollectionConfig): boolean {
  return !isCollectionConfig(config) || isReachableCollection(config);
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
  /** The session's `incarnationToken`, which a file at its own address belongs to. */
  readonly incarnation: string | undefined;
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
  /** The run's resolver identity, as its door set it. */
  readonly runResolvedBy: string | undefined;
  /** This flow's session-scoped declarations, by accessor, and every accessor's scope. */
  readonly sessionResourceConfigs: Record<string, ResourceConfig | ResourceCollectionConfig>;
  readonly accessorScope: Record<string, "session" | "user" | "org">;
  /** The ownership buckets a session key routes by. */
  readonly scopeBuckets: Pick<Record<ContentScopeType, OwnershipBuckets>, "session">;
  /**
   * In a view, what records each read of a named session's resources, by its
   * session, accessor and storage reach, so the view hears a change there.
   * Absent outside a view. A view writes nothing: its stores refuse every
   * write (`read_only`), a named session's as its own.
   */
  readonly recordNamedRead?: (session: string, accessor: string, reach: StorageReach) => void;
  /** The run's own `ctx.resources`, which naming its own session answers with. */
  readonly flatResourcesRegistry: ResourceRegistry<Record<string, AnyResourceRef>>;
  /** The code that serves the run's own resources, handed a named session's cell. */
  readonly makeKeyPersisters: (
    cell: ResourceCell
  ) => Pick<ScopeRegistryOptions, "mutateResourceKey" | "deleteResourceKey" | "persistResourceContentKey" | "deleteResourceContentKey" | "persistResourceFileKey" | "readResourceFileKey">;
  readonly makeLazyLoad: (cell: ResourceCell) => ScopeLazyLoad | undefined;
  readonly makeResourceChangeHandler: (scope: "session", named: NamedSessionTarget) => ScopeRegistryOptions["onResourceChanged"];
  readonly recordResourceLoad: NonNullable<ScopeRegistryOptions["recordResourceLoad"]>;
  /**
   * The run's template resolver for every scope but the session: a named
   * session's `contentTemplateRef` looks in that session's resources first,
   * then here, as the run's own looks in its own session first.
   */
  readonly resolveTemplateOutsideSession: (ref: string) => string | null;
  readonly buildProjectedResourceContext: (scope: "session", scopeId: string) => ProjectedResourceContext;
};

/**
 * The principal a run reaches other sessions as, and the fence its reach
 * passes first: from the run itself, never a payload. Shared by
 * `ctx.resources.at` and `ctx.resources.acrossSessions()`, so the two admit
 * alike.
 */
export function namedReach(
  run: Pick<NamedSessionAtInputs, "options" | "userId" | "resolvedOrgId" | "sessionId" | "runResolvedBy">
): { principal: Principal; fence: { origin: ReturnType<typeof readDeliveryOrigin>; sessionId: string } } {
  const { options, userId, resolvedOrgId, sessionId, runResolvedBy } = run;
  return {
    principal: {
      userId,
      orgId: resolvedOrgId,
      ...(options.tenantId !== undefined ? { tenantId: options.tenantId } : {}),
      ...(runResolvedBy !== undefined ? { resolvedBy: runResolvedBy } : {})
    },
    fence: { origin: readDeliveryOrigin(options.source, options.metadata), sessionId }
  };
}

/** The session and accessor a handle `ctx.resources.at` handed out reaches. */
export type ReachedHandle = { readonly session: string; readonly accessor: string };

/** A handle `ctx.resources.at` hands out: a collection's, or a single resource's async one. */
type NamedHandle = AnyResourceRef | NamedSessionResourceRef<JsonObject>;

/**
 * A single resource as `ctx.resources.at` hands it out: each verb of the ref
 * `single` resolves to, awaited first, so the admission (and, in another
 * session, the load of its key) comes before every read and write.
 */
function asyncSingleResource(
  path: string,
  config: ResourceConfig,
  single: () => Promise<ResourceRef<JsonObject>>
): NamedSessionResourceRef<JsonObject> {
  return {
    path,
    scope: "session",
    config,
    readState: async () => (await single()).state,
    patchState: async (updates) => (await single()).patchState(updates),
    setState: async (next) => (await single()).setState(next),
    updateState: async (updater) => (await single()).updateState(updater),
    incState: async (increments) => (await single()).incState(increments),
    pushState: async (field, value) => (await single()).pushState(field, value),
    getOrPatchState: async (key, compute) => (await single()).getOrPatchState(key, compute),
    readContent: async () => (await single()).readContent(),
    readContentRaw: async () => (await single()).readContentRaw(),
    writeContent: async (content) => (await single()).writeContent(content),
    writeFile: async (file) => (await single()).writeFile(file),
    readFile: async () => (await single()).readFile()
  };
}

/** A run's named reach: `ctx.resources.at`, and which session a handle it handed out reaches. */
export type NamedSessionAt = {
  readonly at: (target: { readonly session: string }) => ResourceRegistry<Record<string, AnyResourceRef>>;
  /** `at` for a session the server recorded (`HELD_SESSION_SEAM`): past the delivery fence, under every other check. */
  readonly atHeld: NamedSessionAt["at"];
  /**
   * The session and accessor behind `handle`, when `at` handed it out in this
   * run; `undefined` for any other object. What a board notice for a row
   * written through it is published by: the named session's own topic.
   */
  readonly reachedThrough: (handle: object) => ReachedHandle | undefined;
};

/**
 * `ctx.resources.at({ session })`: another session's resources, this flow's
 * session-scoped collections and single resources there, by this flow's
 * definitions. A single resource there is an async handle: its state can't be
 * a property read, since it waits on the admission too. Each verb waits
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
 * publishes on the named session's topics and, for a collection or single
 * resource with a `wakeEntry`, owes a wake on that session's entry before it
 * is written.
 *
 * A view reaches another session too, admitted the same way (a user or org
 * view, with no session of its own, by its principal alone), for reads only:
 * its stores refuse every write with `read_only`. Each read is recorded
 * (`recordNamedRead`) once the session is admitted, so the view hears a
 * change there on that session's topic.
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
    runResolvedBy,
    sessionResourceConfigs,
    accessorScope,
    scopeBuckets,
    flatResourcesRegistry,
    makeKeyPersisters,
    makeLazyLoad,
    makeResourceChangeHandler,
    recordResourceLoad,
    resolveTemplateOutsideSession,
    buildProjectedResourceContext,
    recordNamedRead
  } = inputs;
  const { principal: namedPrincipal, fence: namedFence } = namedReach({ options, userId, resolvedOrgId, sessionId, runResolvedBy });
  /** Each session-scoped declaration's storage key, by accessor. */
  const storageKeys = resourceStorageKeys(sessionResourceConfigs);
  /** Every handle `at` handed out, with the session and accessor it reaches. */
  const reachedHandles = new WeakMap<object, ReachedHandle>();
  /** An admitted session: its record, the registry over its resources, and the loader a single resource reads through first. */
  type NamedRegistry = {
    readonly registry: ResourceRegistry<Record<string, AnyResourceRef>>;
    readonly load: (storageKey: string) => Promise<unknown>;
  };
  type NamedReach = NamedRegistry & { readonly record: SessionRecord };
  const namedReaches = new Map<string, Promise<NamedReach | undefined>>();
  /** Each admission's cell, numbered: a cell's loads are its own, never another incarnation's still in flight. */
  let cellsBuilt = 0;
  /** Admit `target` from scratch, and keep the answer for this run's later verbs. */
  const admitReach = (target: string): Promise<NamedReach | undefined> => {
    const reach = (async (): Promise<NamedReach | undefined> => {
      const flows = options.requestHost?.flows;
      if (flows === undefined) return undefined;
      const record = await admitNamedSession(
        { stores, registry: flows, hostResolver: options.effectiveRuntimeConfig?.hostResolver, principal: namedPrincipal, sessionId },
        target
      );
      return record === undefined ? undefined : { record, ...buildNamedRegistry(target, record, flows) };
    })();
    namedReaches.set(target, reach);
    return reach;
  };
  const reachNamed = async (target: string): Promise<NamedRegistry | undefined> => {
    const kept = namedReaches.get(target);
    if (kept === undefined) return admitReach(target);
    const admitted = await kept;
    if (admitted === undefined) return undefined;
    // The record as it stands now: still the one admitted, or admitted again.
    const now = await stores.session.get(resolveSessionStorageKey(target, options.tenantId));
    if (now !== undefined && isSameSessionRecord(now, admitted.record)) return admitted;
    return admitReach(target);
  };
  /** The registry over `target`'s resources, admitted as `record`, whose owning flow `flows` resolves. */
  const buildNamedRegistry = (
    target: string,
    record: SessionRecord,
    flows: Pick<FlowRegistry, "get" | "list">
  ): NamedRegistry => {
    const key = resolveSessionStorageKey(target, options.tenantId);
    const lineage = resolveLineageId({ id: key, lineageId: record.lineageId });
    const cell: ResourceCell = {
      scope: "session",
      token: `session@${key}#${(cellsBuilt += 1)}`,
      stateRef: { current: ownKeyRecord<JsonObject>() },
      contentRef: { current: ownKeyRecord<string>() },
      versionRef: { current: ownKeyRecord<number>() },
      loadedPrefixes: new Set(),
      missing: new Set(),
      deletedState: new Set(),
      deletedContent: new Set(),
      scopeIdOf: (storageKey) => (resolveOwnershipFlag(scopeBuckets.session, storageKey) === true ? lineage : key),
      storageScopeOf: (scopeId) => (scopeId === lineage ? "lineage" : "session"),
      incarnation: record.incarnationToken
    };
    // Everything reads through the lazy loaders: nothing of this session's
    // resources was loaded when the run started. A collection loads on each
    // verb by itself; a single resource's handle loads its key first.
    const configs = ownKeyRecord<ResourceConfig | ResourceCollectionConfig>();
    for (const [accessor, config] of Object.entries(sessionResourceConfigs)) {
      if (!isNamedReachable(config)) continue;
      configs[accessor] = isCollectionConfig(config) ? { ...config, prefetchMode: "lazy" } : config;
    }
    /**
     * The declaration whose `wakeEntry` a write at `storageKey` owes, if any:
     * a single resource's own, when the key is its and it names one; else the
     * waking collection whose pattern matches (validated at definition: no two
     * of those overlap with different entries, and no waking single sits in
     * one with a different entry).
     */
    const wakingConfigOf = (storageKey: string): { readonly name: string; readonly wakeEntry: string } | undefined => {
      const single = Object.entries(configs).find(([accessor, config]) => !isCollectionConfig(config) && (storageKeys[accessor] ?? accessor) === storageKey);
      // A single naming no entry of its own falls to the collection whose pattern matches its key.
      const singleEntry = single?.[1].wakeEntry;
      if (singleEntry !== undefined) return { name: `Resource "${storageKey}"`, wakeEntry: singleEntry };
      const collection = Object.values(configs).find(
        (config): config is ResourceCollectionConfig & { wakeEntry: string } =>
          isCollectionConfig(config) && config.wakeEntry !== undefined && matchesPattern(config.pattern, storageKey)
      );
      return collection === undefined ? undefined : { name: `Collection "${collection.pattern}"`, wakeEntry: collection.wakeEntry };
    };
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
     *   declaration's `wakeEntry`: such a wake could never be paid.
     */
    const oweTurnBeforeWrite = async (storageKey: string): Promise<void> => {
      const config = wakingConfigOf(storageKey);
      if (config === undefined) return;
      const entry = config.wakeEntry;
      if (!owner.ok || owner.flow.internal?.actions?.[entry] === undefined) {
        throw new Error(
          `${config.name} wakes "${entry}" in the session it writes, but that session's flow ` +
            `"${record.flowId ?? record.flowKind}" declares no internal entry "${entry}". Declare it there, or drop its wakeEntry.`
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
        // Only a held write gets here from an outside delivery's run: the turn it starts keeps the origin.
        ...(namedFence.origin !== undefined ? { origin: namedFence.origin } : {}),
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
    const lazyLoad = makeLazyLoad(cell);
    /** A template ref names a resource in this session first, then the run's user and org, as the run's own resolver orders its scopes. */
    const templateResolverRef = {
      current: (ref: string): string | null => {
        return contentTextOf(cell.contentRef.current[ref]) ?? resolveTemplateOutsideSession(ref);
      }
    };
    const registry = createScopeResourceRegistry({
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
        // The registry deletes the entry's content next, row or none.
        contentDeletesOwed.add(storageKey);
        return deleted;
      },
      persistResourceContentKey: async (storageKey, content) => {
        await oweTurnBeforeWrite(storageKey);
        return persisters.persistResourceContentKey(storageKey, content);
      },
      persistResourceFileKey: async (storageKey, file) => {
        await oweTurnBeforeWrite(storageKey);
        return persisters.persistResourceFileKey(storageKey, file);
      },
      deleteResourceContentKey: async (storageKey) => {
        if (!contentDeletesOwed.delete(storageKey)) await oweTurnBeforeWrite(storageKey);
        return persisters.deleteResourceContentKey(storageKey);
      },
      onResourceChanged: makeResourceChangeHandler("session", { sessionId: target, ownerUserId: record.userId, ownerOrgId: record.orgId, ownerFlowId: record.flowId ?? record.flowKind }),
      lazyLoad,
      recordResourceLoad,
      templateResolverRef,
      projectedResourceContext: buildProjectedResourceContext("session", target),
      actorUserId: userId
    });
    return { registry, load: async (storageKey) => lazyLoad?.getInstance(storageKey) };
  };
  /**
   * `at` naming the run's own session: the run's own registry, each single
   * session resource in it handed out as the same async handle another
   * session's is, so a block that names a session it was handed meets one
   * shape whichever session it is. The handles read and write the run's own
   * refs, through the one cache it holds. Built on each call, over the run's
   * registry as its prototype, so every other member (its collections, a
   * member given it later) is the registry's own, read at use.
   */
  const ownSessionAt = (): ResourceRegistry<Record<string, AnyResourceRef>> => {
    const own = flatResourcesRegistry as unknown as Record<string, AnyResourceRef | undefined>;
    const singles: Record<string, NamedHandle> = Object.create(null);
    const singleOf = new Map<AnyResourceRef, NamedHandle>();
    for (const [accessor, config] of Object.entries(sessionResourceConfigs)) {
      if (accessorScope[accessor] !== "session" || isCollectionConfig(config)) continue;
      const ref = own[accessor] as ResourceRef<JsonObject> | undefined;
      if (ref === undefined) continue;
      singles[accessor] = asyncSingleResource(ref.path, config, async () => ref);
      singleOf.set(ref, singles[accessor]);
    }
    return Object.assign(Object.create(flatResourcesRegistry) as object, singles, {
      get: (name: string) => singles[String(name)] ?? flatResourcesRegistry.get(name),
      list: () => flatResourcesRegistry.list().map((handle) => singleOf.get(handle) ?? handle),
      at: atSession
    }) as unknown as ResourceRegistry<Record<string, AnyResourceRef>>;
  };
  /** @param held The session is one the server recorded, not one the run named: the delivery fence doesn't ask of it. */
  const reachSession = (target: { readonly session: string }, held: boolean): ResourceRegistry<Record<string, AnyResourceRef>> => {
    const named = target?.session;
    // Naming the run's own session answers with its own resources, through the one cache it already holds.
    if (!noSession && named === sessionId) return ownSessionAt();
    /**
     * The named session's resources for a verb on `accessor`, or the refusal
     * every verb shares. In a view, the read is recorded once the session is
     * admitted: a session refused, or no one's, never has its topic named.
     */
    const open = async (accessor: string): Promise<NamedRegistry> => {
      if (!held) fenceNamedReach(namedFence, named);
      const reached = typeof named === "string" ? await reachNamed(named) : undefined;
      if (reached === undefined) throw new SessionNotFoundError();
      recordNamedRead?.(named, accessor, storageReachOf(sessionResourceConfigs[accessor]!, storageKeys[accessor] ?? accessor));
      return reached;
    };
    const handles: Record<string, NamedHandle> = Object.create(null);
    for (const [accessor, config] of Object.entries(sessionResourceConfigs)) {
      if (accessorScope[accessor] !== "session" || !isNamedReachable(config)) continue;
      if (!isCollectionConfig(config)) {
        const path = storageKeys[accessor] ?? accessor;
        /** The single resource there, its key loaded: what each verb of its handle acts on. */
        const single = async (): Promise<ResourceRef<JsonObject>> => {
          const reached = await open(accessor);
          await reached.load(path);
          // A template it renders through is read from this session too. Recorded here
          // whether or not the session holds it (one made there later shadows the rest);
          // the fallback to the run's user and org records each scope it searches
          // (`resolveTemplateOutsideSession`), as the run's own resolver does.
          if (config.contentTemplateRef !== undefined) {
            await reached.load(config.contentTemplateRef);
            recordNamedRead?.(named, config.contentTemplateRef, { key: config.contentTemplateRef });
          }
          return reached.registry[accessor] as ResourceRef<JsonObject>;
        };
        handles[accessor] = asyncSingleResource(path, config, single);
        reachedHandles.set(handles[accessor], { session: named, accessor });
        continue;
      }
      const via = async (): Promise<ResourceCollectionRef<JsonObject>> =>
        (await open(accessor)).registry[accessor] as ResourceCollectionRef<JsonObject>;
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
        findPage: async (index, value, page) => (await via()).findPage(index, value, page),
        delete: async (key) => (await via()).delete(key),
        count: async () => (await via()).count()
      } satisfies ResourceCollectionRef<JsonObject>;
      reachedHandles.set(handles[accessor], { session: named, accessor });
    }
    const resolve = (name: string): NamedHandle => {
      const handle = handles[name];
      if (handle !== undefined) return handle;
      if (accessorScope[name] === undefined) throw new Error(`Resource "${name}" is not registered`);
      throw new Error(
        `Resource "${name}" can't be reached in another session: \`ctx.resources.at\` reaches the session-scoped single resources and stored collections`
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
  const atSession: NamedSessionAt["at"] = (target) => reachSession(target, false);
  return { at: atSession, atHeld: (target) => reachSession(target, true), reachedThrough: (handle) => reachedHandles.get(handle) };
}

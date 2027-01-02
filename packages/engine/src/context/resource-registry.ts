/**
 * Builds the `ResourceRegistry` for one scope (session, user or org): single
 * resources, collections with eviction, lazy loading and lifecycle hooks. Also
 * holds the normalize and load helpers that fill the per-scope caches.
 */

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type {
  CollectionHookContext,
  ProjectedResourceCollectionConfig,
  ProjectedResourceCollectionRef,
  ProjectedResourceContext,
  ProjectedResourceRef,
  JsonObject,
  JsonValue,
  ResourceConfig,
  ResourceCollectionConfig,
  ResourceCollectionRef,
  DeclaredResourceIndex,
  ResourceFile,
  ResourceFindPage,
  ResourceFoundPage,
  ResourceIndexValue,
  ResourceQuery,
  ResourceRef,
  ResourceRegistry,
  ScopeType,
} from "@flow-state-dev/core/types";
import {
  canonicalIndexValue,
  canonicalIndexValues,
  declaredIndexes,
  resolveCollectionKey,
  matchesPattern,
  getPatternPrefix,
  extractBareTopic,
  isProjectedResourceCollection,
  readProjectedRecord,
  searchProjectedRecords,
  applyGetOrPatchState,
} from "@flow-state-dev/core/types";
import type { ResourceLoadRecord } from "@flow-state-dev/core/items";
import { OWNER_RESOURCE_REFUSAL, ownerKeyAdmits, ownerWritesRefusalForKey } from "../resources/owner-private";
import { cloneValue, resolveClientData, errorText } from "@flow-state-dev/core/helpers";
import { isTraceObservabilityEnabled, RESOURCE_FILE_SEAM } from "@flow-state-dev/core/internal";
import { createResourceEdgeApi } from "@flow-state-dev/core/graph";
import type {
  ContentScopeType,
  StorageScopeType,
  ContentStore,
  ResourceIndexPage,
  ResourceStateStore,
  VersionedResourceState
} from "../stores/types";
import { pageOfKeys } from "../stores/list-order";
import type { ResourceCASIntent } from "../stores/resource-cas";
import { isCollectionConfig } from "../resources/is-collection-config";
import {
  ConcurrentModificationError,
  FlowError,
  ResourceAlreadyExistsError,
  ResourceDeletedError,
  ValidationError
} from "../errors/flow-error";
import { resourceStorageKeys } from "../resources/storage-keys";
import { ownKeyRecord } from "../resources/own-key-record";
import {
  normalizeResourceDefault,
  normalizeResourceState,
  parseResourceWriteState
} from "../resources/normalize-resource-state";
import { isAnchoredPath, resolveContentPath } from "../resources/content-paths";
import { isJsonObject, asJsonObject } from "../utils/json-helpers";
import {
  isResourceTemplate,
  parseResourceTemplate,
  renderResourceTemplate,
} from "@flow-state-dev/core/resource-template";
import { loadResourceTemplate } from "../resource-template-loader";
import { buildProjectedResourceRef } from "../resources/projected-ref";
import { contentFileOf, contentTextOf } from "../resources/resource-content";

function asJsonValue(value: unknown): JsonValue {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((entry) => asJsonValue(entry)) as JsonValue;
  }

  if (!isJsonObject(value)) {
    return {};
  }

  const out: JsonObject = {};
  for (const [key, entry] of Object.entries(value)) {
    out[key] = asJsonValue(entry);
  }

  return out;
}

/**
 * The change types the mutation seam reports, also the client `resource_change`
 * wire format. A content write is an `"updated"` with
 * {@link ResourceChangeDelta.contentWrite} set; the reactive dispatcher maps it
 * to `contentUpdated`.
 */
export type ResourceSeamChangeType = "created" | "updated" | "deleted";

/**
 * What a mutation passes to `onResourceChanged` for the reactive payload.
 * `state` is the post-mutation state (none for `deleted`) and `prevState` the
 * pre-mutation state (none for `created`). `evicted` is `true` only for a
 * capacity-driven removal. `contentWrite` marks a `writeContent()`, which has no
 * state delta.
 */
export interface ResourceChangeDelta {
  state?: JsonObject;
  prevState?: JsonObject;
  evicted?: boolean;
  contentWrite?: boolean;
}

function updateObjectState(
  currentState: JsonObject,
  updates: Partial<JsonObject>
): JsonObject {
  const next: JsonObject = {
    ...currentState
  };

  for (const [key, value] of Object.entries(updates)) {
    if (value === undefined) {
      delete next[key];
      continue;
    }

    next[key] = value;
  }

  return next;
}

// --- Delta verbs (`incState` / `pushState`) ---

/** What a delta mutator decided for one attempt: the state to write, or a refusal that is not yet final. */
type DeltaOutcome =
  | { ok: true; next: JsonObject }
  | { ok: false; error: FlowError };

/**
 * Name the kind of a stored JSON value, for the refusal message. Never called
 * with an absent or `null` value: those are a field's empty state.
 */
function describeJsonType(value: JsonValue): string {
  return Array.isArray(value) ? "array" : typeof value;
}

function refuseDelta(message: string): { ok: false; error: FlowError } {
  return {
    ok: false,
    // A caller error: the stored value's type will not change on a retry.
    error: new FlowError(message, { code: "resource_delta_refused", retryable: false })
  };
}

/**
 * The refusal every `writable: false` write throws. Non-retryable, because a
 * retry would re-run the whole block and replay its side effects.
 */
function readOnlyRefusal(message: string): FlowError {
  return new FlowError(message, { code: "resource_read_only", retryable: false });
}

/**
 * Read a state field as an own property. Field names come from the caller, and
 * a bare lookup of `constructor` or `toString` would return the inherited member
 * and turn a first write into a wrong-kind refusal.
 */
function ownField(current: JsonObject, field: string): JsonValue | undefined {
  return Object.hasOwn(current, field) ? current[field] : undefined;
}

/**
 * Write a state field as an own property. Plain assignment to `"__proto__"`
 * sets the prototype instead, so the delta would report success and store
 * nothing.
 */
function setOwnField(target: JsonObject, field: string, value: JsonValue): void {
  Object.defineProperty(target, field, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
}

/**
 * `incState`'s mutator body. Returns only once every field passed, so a call
 * with one wrong-typed field applies none of it. An absent or `null` field
 * starts from `0`.
 */
function applyIncrements(
  current: JsonObject,
  label: string,
  increments: Record<string, number | undefined>
): DeltaOutcome {
  const next: JsonObject = { ...current };

  for (const [field, delta] of Object.entries(increments)) {
    if (delta === undefined) continue;

    const stored = ownField(current, field);
    if (stored !== undefined && stored !== null && typeof stored !== "number") {
      return refuseDelta(
        `Resource "${label}" incState target "${field}" is not a number (got ${describeJsonType(stored)})`
      );
    }

    const result = (typeof stored === "number" ? stored : 0) + delta;
    // Checked on the result, which also catches an overflow of two finite
    // operands. `z.number()` accepts ±Infinity, and adapters store state as
    // JSON, which would write `null` in its place.
    if (!Number.isFinite(result)) {
      return refuseDelta(
        `Resource "${label}" incState result for "${field}" is not finite (${String(result)})`
      );
    }

    setOwnField(next, field, result);
  }

  return { ok: true, next };
}

/** `pushState`'s mutator body: append one value. An absent or `null` field starts from `[]`. */
function applyPush(
  current: JsonObject,
  label: string,
  field: string,
  value: JsonValue
): DeltaOutcome {
  const stored = ownField(current, field);
  if (stored !== undefined && stored !== null && !Array.isArray(stored)) {
    return refuseDelta(
      `Resource "${label}" pushState target "${field}" is not an array (got ${describeJsonType(stored)})`
    );
  }

  const base = Array.isArray(stored) ? stored : [];
  const next: JsonObject = { ...current };
  setOwnField(next, field, [...base, value]);
  return { ok: true, next };
}

/**
 * Returned by a write mutator to store nothing: the CAS driver then gets back
 * the exact basis it handed out, unparsed.
 *
 * Returning `current` is not enough. The write-path parse normalizes, so it
 * could fill a default or strip a key and make the driver persist a changed row
 * for a refused call, or reject a stale cached row before any conflict is seen.
 */
const WRITE_UNCHANGED: unique symbol = Symbol("resource.write.unchanged");
type WriteUnchanged = typeof WRITE_UNCHANGED;

/** A write mutator for the persist helpers. Only the delta verbs return {@link WRITE_UNCHANGED}. */
type ResourceWriteMutator = (
  current: JsonObject
) => JsonObject | WriteUnchanged | Promise<JsonObject | WriteUnchanged>;

/**
 * Wrap a delta mutator so a refusal is final only against a confirmed basis: the
 * row the write would actually have committed against.
 *
 * A throw inside the mutator would escape `runResourceCAS` before it observes
 * any conflict, failing the caller over a stale cached value. So a refusing
 * attempt yields {@link WRITE_UNCHANGED}, which the driver verifies as a no-op:
 * the refusal stands if the row has not moved, and the mutator re-runs on the
 * fresh row if it has. `refusal()` reports the last attempt only.
 * `deferWriteError` gives a schema rejection the same treatment.
 */
function createDeltaMutator(apply: (current: JsonObject) => DeltaOutcome): {
  mutator: (current: JsonObject) => JsonObject | WriteUnchanged;
  refusal: () => FlowError | undefined;
  deferWriteError: (error: FlowError) => void;
} {
  let refusal: FlowError | undefined;
  return {
    mutator: (current) => {
      // Reset per attempt: a retry runs against a different row. This also
      // clears a schema failure deferred by the previous attempt.
      refusal = undefined;
      const outcome = apply(current);
      if (outcome.ok) return outcome.next;
      refusal = outcome.error;
      return WRITE_UNCHANGED;
    },
    refusal: () => refusal,
    deferWriteError: (error) => {
      refusal = error;
    }
  };
}

/**
 * Run one write mutator attempt and parse what it produced against its
 * `stateSchema`. With `deferWriteError` (delta verbs only) a
 * {@link ValidationError} hands the basis back unchanged, so the driver verifies
 * the row before the failure becomes final; see {@link createDeltaMutator}.
 */
async function runWriteMutator(
  mutate: ResourceWriteMutator,
  stateSchema: ResourceConfig["stateSchema"],
  label: string,
  current: JsonObject,
  deferWriteError: ((error: FlowError) => void) | undefined
): Promise<JsonObject> {
  const next = await mutate(current);
  if (next === WRITE_UNCHANGED) return current;

  try {
    return parseResourceWriteState(stateSchema, next, label);
  } catch (error) {
    if (deferWriteError === undefined || !(error instanceof ValidationError)) throw error;
    deferWriteError(error);
    return current;
  }
}

/**
 * The state a write to a `stampOrgId` collection instance may store, with the
 * organization the server records.
 *
 * - New instance (`basis` undefined): the executing run's org.
 * - Row that stores an org: that org, always.
 * - Row with no org: stays absent unless the caller names the run's own org.
 *
 * Naming any other org throws, before anything is persisted.
 */
function applyStampedOrgId(
  next: JsonObject | WriteUnchanged,
  basis: JsonObject | undefined,
  executionOrgId: string,
  label: string
): JsonObject | WriteUnchanged {
  if (next === WRITE_UNCHANGED) return next;
  const stored = basis?.orgId ?? undefined;
  const { orgId: named, ...rest } = next;
  if (named == null) {
    const orgId = stored ?? (basis === undefined ? executionOrgId : undefined);
    return orgId === undefined ? rest : { ...rest, orgId };
  }
  const allowed = stored ?? executionOrgId;
  if (named !== allowed) {
    throw new Error(
      `Resource "${label}" names organization ${JSON.stringify(named)}, but ` +
        (stored != null
          ? `it belongs to organization ${JSON.stringify(stored)}; an update cannot move it to another organization.`
          : `this execution runs in organization ${JSON.stringify(executionOrgId)}. ` +
            `This collection records the creating execution's organization; omit orgId.`)
    );
  }
  return next;
}

/**
 * Outcome of a lazy on-demand load. `fetched` is false when the cache already
 * held it; `durationMs` is the wall time of the store round-trip.
 */
export type LazyLoadOutcome = { fetched: boolean; durationMs: number };

/**
 * On-demand loaders for a scope's lazy collections: one instance (state and
 * content), or everything under a key prefix. Both are single-flight and never
 * overwrite a cached entry, so a concurrent mutation survives a read in flight.
 */
export type ScopeLazyLoad = {
  getInstance(storageKey: string): Promise<LazyLoadOutcome>;
  getByPrefix(keyPrefix: string): Promise<LazyLoadOutcome>;
};

/**
 * The default state for a bare `stateSchema`. Differs from
 * `normalizeResourceDefault`: there is no `config.default`, and a schema that
 * parses to a non-object settles as `{}` instead of trying the next step.
 */
export function normalizeStateDefault(
  stateSchema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } } | undefined
): JsonObject {
  if (stateSchema === undefined) {
    return {};
  }

  const parsedFromUndefined = stateSchema.safeParse(undefined);
  if (parsedFromUndefined.success) {
    return asJsonObject(parsedFromUndefined.data);
  }

  const parsedFromEmptyObject = stateSchema.safeParse({});
  if (parsedFromEmptyObject.success) {
    return asJsonObject(parsedFromEmptyObject.data);
  }

  return {};
}

export function normalizeScopeResources(
  configs: Record<string, ResourceConfig | ResourceCollectionConfig> | undefined,
  seed: Record<string, unknown> | undefined
): Record<string, JsonObject> {
  const normalized = ownKeyRecord<JsonObject>();
  const storageKeys = resourceStorageKeys(configs);

  for (const [accessor, config] of Object.entries(configs ?? {})) {
    // Skip collection configs — their instances are stored with path-based keys
    if (isCollectionConfig(config)) continue;

    const storageKey = storageKeys[accessor]!;
    if (storageKey in normalized) continue; // dual-registered alias
    normalized[storageKey] = normalizeResourceState(
      config,
      seed?.[storageKey]
    );
  }

  // Preserve any collection instance data from seed
  if (seed !== undefined) {
    for (const [key, value] of Object.entries(seed)) {
      if (key in normalized) continue; // already handled as static
      if (isJsonObject(value)) {
        normalized[key] = asJsonObject(value);
      }
    }
  }

  return normalized;
}

export function normalizeScopeResourceContent(
  configs: Record<string, ResourceConfig | ResourceCollectionConfig> | undefined,
  seed: Record<string, unknown> | undefined
): Record<string, string> {
  const normalized = ownKeyRecord<string>();
  const storageKeys = resourceStorageKeys(configs);

  for (const [accessor, config] of Object.entries(configs ?? {})) {
    // Skip collection configs — collection instances don't have definition-time content
    if (isCollectionConfig(config)) continue;

    const storageKey = storageKeys[accessor]!;
    if (storageKey in normalized) continue; // dual-registered alias

    const existing = seed?.[storageKey];
    if (typeof existing === "string") {
      normalized[storageKey] = existing;
      continue;
    }

    if (typeof config.content === "string") {
      normalized[storageKey] = config.content;
      continue;
    }

    const contentFile = config.contentFile;
    if (typeof contentFile === "string" || isAnchoredPath(contentFile)) {
      // See `resolveContentPath` for how bare and anchored paths resolve.
      const filePath = resolveContentPath(contentFile, "contentFile", accessor);
      try {
        normalized[storageKey] = readFileSync(filePath, "utf8");
      } catch (err: unknown) {
        const message = errorText(err);
        throw new Error(
          `Failed to load contentFile for resource "${accessor}" (path: ${filePath}): ${message}`
        );
      }
    }
  }

  // Preserve any collection instance content from seed
  if (seed !== undefined) {
    for (const [key, value] of Object.entries(seed)) {
      if (key in normalized) continue;
      if (typeof value === "string") {
        normalized[key] = value;
      }
    }
  }

  return normalized;
}

/**
 * Replace each path-valued `contentTemplate` with its parsed `ResourceTemplate`,
 * in place, so downstream code never sees a raw path. Paths resolve as in
 * `resolveContentPath`.
 */
export function resolveStringContentTemplates(
  configs: Record<string, ResourceConfig | ResourceCollectionConfig>
): void {
  for (const [accessor, config] of Object.entries(configs)) {
    const contentTemplate = config.contentTemplate;
    if (typeof contentTemplate !== "string" && !isAnchoredPath(contentTemplate)) continue;
    const filePath = resolveContentPath(contentTemplate, "contentTemplate", accessor);
    try {
      (config as { contentTemplate: unknown }).contentTemplate =
        loadResourceTemplate(filePath, pathToFileURL(filePath).href);
    } catch (cause) {
      const message = errorText(cause);
      throw new Error(
        `Failed to load contentTemplate for resource "${accessor}" (path: ${filePath}): ${message}`
      );
    }
  }
}

/**
 * Load only the content a scope's declared resources reference: a single
 * resource by key, a collection by its pattern prefix. An empty prefix loads the
 * whole scope. With no declared resources, nothing is read.
 */
export async function loadDeclaredScopeContent(
  content: Pick<ContentStore, "get" | "getByPrefix">,
  scopeType: StorageScopeType,
  scopeId: string,
  configs: Record<string, ResourceConfig | ResourceCollectionConfig>
): Promise<Record<string, string>> {
  const accessors = Object.entries(configs);
  if (accessors.length === 0) return ownKeyRecord();

  const storageKeys = resourceStorageKeys(configs);
  const fixedKeys = new Set<string>();
  const collectionReads: Array<Promise<Record<string, string>>> = [];

  for (const [accessor, config] of accessors) {
    // Projected collections hold no content in storage.
    if (isProjectedResourceCollection(config)) continue;
    if (isCollectionConfig(config)) {
      const prefix = getPatternPrefix(config.pattern);
      // An empty prefix (e.g. `[topic]/observations`) loads every key in the scope.
      const keyPrefix = prefix === "" ? "" : `${prefix}/`;
      collectionReads.push(content.getByPrefix(scopeType, scopeId, keyPrefix));
    } else {
      fixedKeys.add(storageKeys[accessor]!);
    }
  }

  const [collectionResults, fixedResults] = await Promise.all([
    Promise.all(collectionReads),
    Promise.all(
      [...fixedKeys].map(
        async (key) => [key, await content.get(scopeType, scopeId, key)] as const
      )
    )
  ]);

  const seed = ownKeyRecord<string>();
  for (const result of collectionResults) {
    Object.assign(seed, result);
  }
  for (const [key, value] of fixedResults) {
    if (typeof value === "string") seed[key] = value;
  }
  return seed;
}

/** Load only the state a scope's declared resources reference; see {@link loadDeclaredScopeContent}. */
export async function loadDeclaredResourceState(
  resourceState: ResourceStateStore,
  scopeType: StorageScopeType,
  scopeId: string,
  configs: Record<string, ResourceConfig | ResourceCollectionConfig>
): Promise<Record<string, VersionedResourceState>> {
  const accessors = Object.entries(configs);
  if (accessors.length === 0) return ownKeyRecord();

  const storageKeys = resourceStorageKeys(configs);
  const fixedKeys = new Set<string>();
  const collectionReads: Array<Promise<Record<string, VersionedResourceState>>> = [];

  for (const [accessor, config] of accessors) {
    // Projected collections hold no state in storage.
    if (isProjectedResourceCollection(config)) continue;
    if (isCollectionConfig(config)) {
      const prefix = getPatternPrefix(config.pattern);
      const keyPrefix = prefix === "" ? "" : `${prefix}/`;
      collectionReads.push(resourceState.getByPrefix(scopeType, scopeId, keyPrefix));
    } else {
      fixedKeys.add(storageKeys[accessor]!);
    }
  }

  const [collectionResults, fixedResults] = await Promise.all([
    Promise.all(collectionReads),
    Promise.all(
      [...fixedKeys].map(
        async (key) =>
          [key, await resourceState.get(scopeType, scopeId, key)] as const
      )
    )
  ]);

  const seed = ownKeyRecord<VersionedResourceState>();
  for (const result of collectionResults) {
    Object.assign(seed, result);
  }
  for (const [key, value] of fixedResults) {
    if (value !== undefined) seed[key] = value;
  }
  return seed;
}

/**
 * The declared resources that load at request start: flow-level and not lazy.
 * Resources declared inside an action's block tree load at action or block
 * dispatch, and lazy ones on first access.
 */
export function filterFlowLevelEager(
  configs: Record<string, ResourceConfig | ResourceCollectionConfig>,
  flowLevelKeys: ReadonlySet<string>
): Record<string, ResourceConfig | ResourceCollectionConfig> {
  const out = ownKeyRecord<ResourceConfig | ResourceCollectionConfig>();
  for (const [accessor, config] of Object.entries(configs)) {
    if (!flowLevelKeys.has(accessor)) continue;
    if ((config as { prefetchMode?: string }).prefetchMode === "lazy") continue;
    out[accessor] = config;
  }
  return out;
}

/**
 * Fence owner keys on a collection handle, by {@link ownerKeyAdmits}. A fenced
 * key is absent for list, count and `getOptional`, and refused for `get` and
 * every write, without saying whether the row exists. Every handle is wrapped,
 * because every collection pattern can resolve onto an owner key. Who may write
 * an owner-writes row is judged where the registry's writes meet the store.
 */
function fenceOwnerKeys(
  handle: ResourceCollectionRef<JsonObject>,
  userId: string | undefined,
): ResourceCollectionRef<JsonObject> {
  const admits = (storageKey: string): boolean => ownerKeyAdmits(handle.config, storageKey, userId);
  const own = (key: string | Record<string, string>): boolean =>
    admits(resolveCollectionKey(handle.pattern, key));
  const refuse = (): never => {
    throw new Error(OWNER_RESOURCE_REFUSAL);
  };
  return {
    ...handle,
    async get(key) {
      if (!own(key)) refuse();
      return handle.get(key);
    },
    async getOptional(key) {
      if (!own(key)) return undefined;
      return handle.getOptional(key);
    },
    async create(key, initial, createOptions) {
      if (!own(key)) refuse();
      return handle.create(key, initial, createOptions);
    },
    async getOrCreate(key, initial) {
      if (!own(key)) refuse();
      return handle.getOrCreate(key, initial);
    },
    async upsert(key, update, createOnly) {
      if (!own(key)) refuse();
      return handle.upsert(key, update, createOnly);
    },
    async delete(key) {
      if (!own(key)) refuse();
      return handle.delete(key);
    },
    async list(listPrefix) {
      const rows = await handle.list(listPrefix);
      return rows.filter((row) => admits(row.path));
    },
    async findBy(index, value) {
      const rows = await handle.findBy(index, value);
      return rows.filter((row) => admits(row.path));
    },
    async findPage(index, value, page) {
      const found = await handle.findPage(index, value, page);
      return { ...found, entries: found.entries.filter((ref) => admits(ref.path)) };
    },
    async count() {
      const rows = await handle.list();
      return rows.filter((row) => admits(row.path)).length;
    },
  };
}

export function createScopeResourceRegistry<TResources extends Record<string, ResourceRef<any>>>(
  unfencedOptions: {
    scope: ScopeType;
    /**
     * Id of the scope instance: `userId`, `orgId` or `sessionId`. Passed to
     * lifecycle hooks as `CollectionHookContext.scopeId`.
     */
    scopeId: string;
    /**
     * The storage cell an instance key is persisted under, resolved as the
     * persisters resolve it: a key a narrower overlapping collection owns reports
     * that collection's cell. Passed to hooks as `CollectionHookContext.cell`.
     */
    cellOf: (storageKey: string) => string;
    configs: Record<string, ResourceConfig | ResourceCollectionConfig> | undefined;
    readResources: () => Record<string, JsonObject>;
    readResourceContent: () => Record<string, string>;
    /**
     * Drive one version-checked write to a state key. Takes the mutator rather
     * than a finished value, so a retry can re-run it. On commit the live scope
     * cache is updated in place, never replaced, so concurrent writes to other
     * keys survive.
     *
     * Resolves `committed: false` only for a verified no-op; callers gate change
     * notifications on it. Rejects when the key was deleted under a `mutate`, or
     * when a `create` lost its race.
     */
    mutateResourceKey: (
      key: string,
      mutator: (current: JsonObject) => JsonObject | Promise<JsonObject>,
      opts?: {
        intent?: ResourceCASIntent;
        /**
         * The state this context reads for the key, for the mutator's first
         * attempt. Supplied by the registry, which knows the declared default of
         * a key absent from the store. Retries use the refreshed store value.
         */
        seed?: JsonObject;
      }
    ) => Promise<{
      committed: boolean;
      /**
       * The state the committed attempt ran against, which differs from what the
       * caller read after a retry. Hooks must report this one as `prevState`.
       */
      previousState: JsonObject;
    }>;
    /**
     * Remove a state key from the store and the live cache. Conditional on the
     * version this context observed; rejects on conflict, so a stale snapshot
     * never tombstones a newer row.
     *
     * @returns `true` when a live row was tombstoned. Callers gate delete hooks
     * and change events on it.
     */
    deleteResourceKey: (key: string) => Promise<boolean>;
    /** Write a resource's content body to the store and the live cache. */
    persistResourceContentKey: (key: string, content: string) => Promise<void>;
    /** Remove a resource's content body from the store and the live cache. */
    deleteResourceContentKey: (key: string) => Promise<void>;
    /** Replace a single resource's content with a file, as {@link persistResourceContentKey} does with text. */
    persistResourceFileKey: (key: string, file: ResourceFile) => Promise<void>;
    /** The file a single resource's content is in the store now, or `undefined` when it isn't one. */
    readResourceFileKey: (key: string) => Promise<ResourceFile | undefined>;
    /**
     * Called after any resource mutation, so the streaming layer can push change
     * events. `projection` carries the instance's projected client data, only for
     * `client.live: true` resources; without it the client refetches.
     */
    onResourceChanged?: (
      resourcePath: string,
      changeType: ResourceSeamChangeType,
      projection?: { delta: JsonValue },
      // Awaitable so reactive blocks run inline within the mutating turn.
      change?: ResourceChangeDelta
    ) => void | Promise<void>;
    /**
     * On-demand loaders for `prefetchMode: 'lazy'` collections. When omitted (mock
     * registries), a lazy collection reads only the cache.
     */
    lazyLoad?: ScopeLazyLoad;
    /**
     * Candidate keys for a collection's `findBy`, from the store's index. A
     * superset: each key is re-checked against its row. When omitted, or when it
     * resolves `undefined` (a store with no index entries), `findBy` scans.
     */
    findIndexedKeys?: (
      collection: ResourceCollectionConfig,
      index: DeclaredResourceIndex,
      value: string,
      page?: ResourceIndexPage
    ) => Promise<string[] | undefined>;
    /**
     * Trace observability. `recordResourceLoad` records one load;
     * `resolveEagerSource` says which stage prefetched a cached read. Both omitted
     * in mock contexts.
     */
    recordResourceLoad?: (rec: Omit<ResourceLoadRecord, "count">) => void;
    resolveEagerSource?: (keyOrPrefix: string) => ResourceLoadRecord["source"];
    /** Cross-scope template resolver, populated post-construction. */
    templateResolverRef?: { current: ((ref: string) => string | null) | null };
    /**
     * Server-derived context for a projected collection's `read` and `search`
     * hooks, never built from caller input. When omitted, one is synthesized from
     * `scope` and `scopeId`.
     */
    projectedResourceContext?: ProjectedResourceContext;
    /** The organization this execution runs under, server-derived. Passed to hooks as `CollectionHookContext.orgId`. */
    orgId: string;
    /**
     * The session's user, when this registry is built for a run. The owner-key
     * fence and the owner-writes rule judge against it.
     */
    actorUserId?: string;
  }
): ResourceRegistry<TResources> {
  // A reader can hold a ref to another user's owner-writes row, so the owner rule
  // is judged here, where every write this registry makes meets the store.
  const declaredConfigs = Object.values(unfencedOptions.configs ?? {});
  const refuseOwnerWrite = (key: string): void => {
    const refusal = ownerWritesRefusalForKey(declaredConfigs, key, unfencedOptions.actorUserId);
    if (refusal !== undefined) throw new Error(refusal);
  };
  const options: typeof unfencedOptions = {
    ...unfencedOptions,
    mutateResourceKey: async (key, mutator, opts) => {
      refuseOwnerWrite(key);
      return unfencedOptions.mutateResourceKey(key, mutator, opts);
    },
    deleteResourceKey: async (key) => {
      refuseOwnerWrite(key);
      return unfencedOptions.deleteResourceKey(key);
    },
    persistResourceContentKey: async (key, content) => {
      refuseOwnerWrite(key);
      return unfencedOptions.persistResourceContentKey(key, content);
    },
    deleteResourceContentKey: async (key) => {
      refuseOwnerWrite(key);
      return unfencedOptions.deleteResourceContentKey(key);
    },
    persistResourceFileKey: async (key, file) => {
      refuseOwnerWrite(key);
      return unfencedOptions.persistResourceFileKey(key, file);
    },
  };
  // Null-prototype, because accessor names are author-supplied: on a plain `{}`,
  // `__proto__` would replace the prototype and `toString` would resolve to the
  // builtin instead of throwing "not registered".
  const handles = Object.create(null) as Record<
    string,
    ResourceRef<JsonObject> | ResourceCollectionRef<JsonObject>
  >;
  const configs = options.configs ?? {};

  // Serialize writes per storage key. The cache is updated only after the store
  // write, so two concurrent writers in this context would otherwise start from
  // the same pre-write state. The stored tail swallows rejections so a failed
  // write cannot wedge the chain; the caller still gets its own result.
  const resourceWriteChains = new Map<string, Promise<unknown>>();
  function serializeResourceWrite<T>(storageKey: string, run: () => Promise<T>): Promise<T> {
    const tail = resourceWriteChains.get(storageKey) ?? Promise.resolve();
    const result = tail.then(run, run);
    resourceWriteChains.set(storageKey, result.then(undefined, () => undefined));
    return result;
  }

  // Single-flight for `getOrPatchState`: concurrent misses on one field share one
  // `compute()`, which runs outside the write lock so fields never block each
  // other. Keyed by storage key and field joined on NUL, since any printable
  // separator could appear in either. Written as an escape: git treats a file
  // with a literal NUL byte as binary.
  const getOrPatchInflight = new Map<string, Promise<JsonValue>>();
  function singleFlightGetOrPatch(
    storageKey: string,
    readState: () => JsonObject,
    ref: Pick<ResourceRef<JsonObject>, "state" | "patchState">,
    key: string,
    compute: () => JsonValue | Promise<JsonValue>
  ): Promise<JsonValue> {
    const existing = readState()[key];
    if (existing !== undefined) return Promise.resolve(existing);
    const flightKey = `${storageKey}\u0000${key}`;
    const pending = getOrPatchInflight.get(flightKey);
    if (pending !== undefined) return pending;
    const run = applyGetOrPatchState(ref, key, compute).finally(() => {
      getOrPatchInflight.delete(flightKey);
    });
    getOrPatchInflight.set(flightKey, run);
    return run;
  }

  /**
   * The live projection for a mutation, or `undefined` when the resource is not
   * `client.live`. Uses `resolveClientData`, as the snapshot does, so the two
   * agree. A throwing projection gives no delta, since the mutation has already
   * committed.
   *
   * With an async `client.data`, two concurrent mutations of one instance can
   * emit out of order, and the client keeps the last one it receives.
   */
  const liveProjection = async (
    cfg: { client?: { live?: boolean }; secret?: ReadonlyArray<string> } | undefined,
    nextState: JsonObject
  ): Promise<{ delta: JsonValue } | undefined> => {
    if (cfg?.client?.live !== true) return undefined;
    try {
      const delta = await resolveClientData(
        cfg as Parameters<typeof resolveClientData>[0],
        nextState
      );
      return { delta };
    } catch {
      return undefined;
    }
  };

  /**
   * Run a single resource's write through the CAS driver. `mutate` is re-run, and
   * its result re-parsed, against refreshed state on every retry.
   */
  const persistResourceState = async (
    name: string,
    config: ResourceConfig,
    mutate: ResourceWriteMutator,
    seed: JsonObject,
    deferWriteError?: (error: FlowError) => void
  ): Promise<{ committed: boolean; previousState: JsonObject }> => {
    if (config.writable === false) {
      throw readOnlyRefusal(`Resource "${name}" is read-only`);
    }

    return options.mutateResourceKey(
      name,
      (current) => runWriteMutator(mutate, config.stateSchema, name, current, deferWriteError),
      { seed }
    );
  };

  /**
   * The text and file verbs of a stored-content ref, for a single resource or a
   * collection instance. A file's bytes are never cached: `readFile` asks the
   * store.
   */
  const contentVerbs = (
    storageKey: string,
    name: string,
    config: Pick<ResourceConfig, "writable" | "contentTemplate" | "contentTemplateRef" | "render">,
    readState: () => JsonObject
  ) => ({
    async readContentRaw(): Promise<string | null> {
      if (isResourceTemplate(config.contentTemplate)) {
        return config.contentTemplate.source;
      }
      if (config.contentTemplateRef !== undefined) {
        const resolver = options.templateResolverRef?.current;
        if (!resolver) return null;
        return resolver(config.contentTemplateRef);
      }
      return contentTextOf(options.readResourceContent()[storageKey]) ?? null;
    },
    async readContent(): Promise<string | null> {
      if (isResourceTemplate(config.contentTemplate)) {
        return renderResourceTemplate(config.contentTemplate, readState());
      }
      if (config.contentTemplateRef !== undefined) {
        const resolver = options.templateResolverRef?.current;
        if (!resolver) {
          throw new Error(
            `Cannot resolve contentTemplateRef "${config.contentTemplateRef}" for resource "${name}" — template resolver not available`
          );
        }
        const rawTemplate = resolver(config.contentTemplateRef);
        if (rawTemplate === null) return null;
        const template = parseResourceTemplate(rawTemplate);
        return renderResourceTemplate(template, readState());
      }
      const raw = contentTextOf(options.readResourceContent()[storageKey]);
      if (raw === undefined) return null;
      return config.render === undefined ? raw : await config.render(raw, readState());
    },
    async writeContent(content: string): Promise<void> {
      if (config.writable === false) {
        throw readOnlyRefusal(`Resource "${name}" content is read-only`);
      }
      await options.persistResourceContentKey(storageKey, content);
      // No state delta: the `contentWrite` marker routes this to
      // `reactTo.contentUpdated`. Persisted first, so a reaction reads the new body.
      await options.onResourceChanged?.(storageKey, "updated", undefined, { contentWrite: true });
    },
    async writeFile(file: ResourceFile): Promise<void> {
      if (config.writable === false) {
        throw readOnlyRefusal(`Resource "${name}" content is read-only`);
      }
      if (config.contentTemplate !== undefined || config.contentTemplateRef !== undefined) {
        throw new FlowError(`Resource "${name}" takes its content from a template, so it can't hold a file.`, {
          code: "resource_content_templated",
          retryable: false
        });
      }
      await options.persistResourceFileKey(storageKey, file);
      await options.onResourceChanged?.(storageKey, "updated", undefined, { contentWrite: true });
    },
    async readFile(): Promise<ResourceFile> {
      const file = await options.readResourceFileKey(storageKey);
      if (file !== undefined) return file;
      throw new FlowError(`Resource "${name}" holds no file. Read text with readContent().`, {
        code: "resource_has_no_file",
        retryable: false
      });
    },
    [RESOURCE_FILE_SEAM]: () => contentFileOf(options.readResourceContent()[storageKey])
  });

  // --- Namespace instance persistence helpers ---
  const persistNamespaceInstanceState = async (
    storageKey: string,
    nsConfig: ResourceCollectionConfig,
    mutate: ResourceWriteMutator,
    seed: JsonObject,
    deferWriteError?: (error: FlowError) => void
  ): Promise<{ committed: boolean; previousState: JsonObject }> => {
    if (nsConfig.writable === false) {
      throw readOnlyRefusal(`Resource "${storageKey}" is read-only`);
    }

    // Judged against the CAS basis, so a retry is judged against the winner's row.
    const write: ResourceWriteMutator =
      nsConfig.stampOrgId === true
        ? async (current) =>
            applyStampedOrgId(await mutate(current), current, options.orgId, storageKey)
        : mutate;

    return options.mutateResourceKey(
      storageKey,
      (current) =>
        runWriteMutator(write, nsConfig.stateSchema, storageKey, current, deferWriteError),
      { seed }
    );
  };

  /** @returns `true` when a live row was actually tombstoned. */
  const deleteNamespaceInstance = async (
    storageKey: string
  ): Promise<boolean> => {
    const deleted = await options.deleteResourceKey(storageKey);
    // Delete the content even if this run never loaded it or no row was left: an
    // earlier delete may have failed between the two.
    await options.deleteResourceContentKey(storageKey);
    return deleted;
  };

  /**
   * The state-writing verbs of a single resource or a collection item. Each
   * write waits its turn for the key, persists, and notifies only after its turn
   * is over. The driver hands `mutate` a clone, so mutating it in place changes
   * neither `previousState` nor the no-op comparison.
   */
  const stateVerbs = (
    storageKey: string,
    readState: () => JsonObject,
    persist: (
      mutate: ResourceWriteMutator,
      seed: JsonObject,
      deferWriteError?: (error: FlowError) => void
    ) => Promise<{ committed: boolean; previousState: JsonObject }>,
    notify: (prev: JsonObject, post: JsonObject) => Promise<void>
  ): Pick<ResourceRef<JsonObject>, "incState" | "pushState" | "patchState" | "setState" | "updateState"> => {
    const write = async (
      mutate: ResourceWriteMutator,
      delta?: ReturnType<typeof createDeltaMutator>
    ): Promise<void> => {
      const { committed, previousState, post } = await serializeResourceWrite(storageKey, async () => ({
        ...(await persist(mutate, readState(), delta?.deferWriteError)),
        post: readState()
      }));
      const refused = delta?.refusal();
      if (refused !== undefined) throw refused;
      if (committed) await notify(previousState, post);
    };
    const writeDelta = (apply: (current: JsonObject) => DeltaOutcome): Promise<void> => {
      const delta = createDeltaMutator(apply);
      return write(delta.mutator, delta);
    };
    return {
      incState: (increments) =>
        writeDelta((current) =>
          applyIncrements(current, storageKey, increments as Record<string, number | undefined>)
        ),
      pushState: (field, value) =>
        writeDelta((current) => applyPush(current, storageKey, field, value as JsonValue)),
      patchState: (updates) => write((current) => updateObjectState(current, updates)),
      setState: (nextState) => write(() => nextState),
      updateState: (updater) => write((current) => updater(current))
    };
  };

  /** Create a ResourceRef for a collection instance at a given storage key. */
  function createNamespaceInstanceRef(
    storageKey: string,
    nsConfig: ResourceCollectionConfig,
    nsHookCtx?: CollectionHookContext
  ): ResourceRef<JsonObject> {
    const readState = (): JsonObject => {
      const raw = options.readResources()[storageKey];
      if (raw !== undefined) return cloneValue(raw);
      // Parse defaults from schema
      const parsed = nsConfig.stateSchema.safeParse({});
      return parsed.success && isJsonObject(parsed.data) ? asJsonObject(parsed.data) : {};
    };

    // Runs after the write lock is released, with the state captured at write
    // time, so a reactive block may patch this same instance without deadlocking.
    const notifyInstanceChange = async (prev: JsonObject, post: JsonObject): Promise<void> => {
      if (nsConfig.onInstanceUpdated && nsHookCtx) {
        await nsConfig.onInstanceUpdated(storageKey, post, prev, nsHookCtx);
      }
      await options.onResourceChanged?.(
        storageKey,
        "updated",
        await liveProjection(nsConfig, post),
        { state: post, prevState: prev, evicted: false }
      );
    };

    const ref: ResourceRef<JsonObject> = {
      path: storageKey,
      scope: options.scope,
      uri: `${options.scope}/${storageKey}`,
      config: nsConfig as unknown as ResourceConfig,
      get state() {
        return readState();
      },
      ...stateVerbs(
        storageKey,
        readState,
        (mutate, seed, deferWriteError) =>
          persistNamespaceInstanceState(storageKey, nsConfig, mutate, seed, deferWriteError),
        notifyInstanceChange
      ),
      getOrPatchState(key: string, compute: () => JsonValue | Promise<JsonValue>): Promise<JsonValue> {
        return singleFlightGetOrPatch(storageKey, readState, ref, key, compute);
      },
      ...contentVerbs(storageKey, storageKey, nsConfig, readState)
    };

    // Each instance ref's `.edges` is backed by its own state.
    if (nsConfig.edges) {
      (ref as { edges?: unknown }).edges = createResourceEdgeApi(
        ref as never,
        nsConfig.edges === true ? {} : nsConfig.edges
      );
    }

    return ref;
  }

  // The read-only handle for a projected collection: `get` and `getOptional` go
  // through the config's `read` hook, never the store.
  function createExternalCollectionHandle(
    extConfig: ProjectedResourceCollectionConfig & ResourceCollectionConfig
  ): ProjectedResourceCollectionRef<JsonObject> {
    const pattern = extConfig.pattern;
    const refScope = options.scope as ProjectedResourceContext["scope"];
    // Per-request read cache and single-flight, keyed by storage key. Never persisted.
    const cache = new Map<string, JsonObject>();
    const inflight = new Map<string, Promise<JsonObject | undefined>>();

    const externalCtx = (): ProjectedResourceContext =>
      options.projectedResourceContext ?? {
        scope: refScope,
        scopeId: options.scopeId,
        userId: options.scopeId,
        flowKind: "",
      };

    const readThrough = (storageKey: string): Promise<JsonObject | undefined> => {
      if (cache.has(storageKey)) return Promise.resolve(cache.get(storageKey));
      const pending = inflight.get(storageKey);
      if (pending !== undefined) return pending;
      const run = (async (): Promise<JsonObject | undefined> => {
        // Throws on schema failure. The app gets the normalized bare topic, not
        // the caller's raw key, so `.get("/AAPL")` and the HTTP route resolve the
        // same record.
        const record = await readProjectedRecord(extConfig, extractBareTopic(pattern, storageKey), externalCtx());
        if (record === undefined) return undefined;
        const state = isJsonObject(record) ? asJsonObject(record) : ({} as JsonObject);
        cache.set(storageKey, state);
        return state;
      })().finally(() => {
        inflight.delete(storageKey);
      });
      inflight.set(storageKey, run);
      return run;
    };

    const makeRef = (storageKey: string): ProjectedResourceRef<JsonObject> =>
      buildProjectedResourceRef({
        scope: refScope,
        storageKey,
        readState: (): JsonObject => {
          const cached = cache.get(storageKey);
          if (cached !== undefined) return cloneValue(cached);
          const parsed = extConfig.stateSchema.safeParse({});
          return parsed.success && isJsonObject(parsed.data) ? asJsonObject(parsed.data) : {};
        },
        contentTemplate: extConfig.contentTemplate,
        contentTemplateRef: extConfig.contentTemplateRef,
        resolveTemplateRef: (ref) => options.templateResolverRef?.current?.(ref) ?? null,
        llmReadable: extConfig.llmReadable,
      });

    return {
      pattern,
      scope: refScope,
      projected: true,
      config: { llmReadable: extConfig.llmReadable, pattern, scope: refScope },
      async get(key: string): Promise<ProjectedResourceRef<JsonObject>> {
        const storageKey = resolveCollectionKey(pattern, key);
        // A single-level `positions/*` must not resolve `positions/AAPL/history`.
        // Checked here because the app's hook would otherwise see the key.
        if (!matchesPattern(pattern, storageKey)) {
          throw new Error(
            `Key "${storageKey}" does not match projected collection pattern "${pattern}"`
          );
        }
        if (!ownerKeyAdmits(extConfig, storageKey, options.actorUserId)) {
          throw new Error(OWNER_RESOURCE_REFUSAL);
        }
        const state = await readThrough(storageKey);
        if (state === undefined) {
          throw new Error(
            `Resource instance "${storageKey}" not found in projected collection "${pattern}"`
          );
        }
        return makeRef(storageKey);
      },
      async getOptional(key: string): Promise<ProjectedResourceRef<JsonObject> | undefined> {
        const storageKey = resolveCollectionKey(pattern, key);
        if (!matchesPattern(pattern, storageKey)) return undefined;
        if (!ownerKeyAdmits(extConfig, storageKey, options.actorUserId)) return undefined;
        const state = await readThrough(storageKey);
        return state === undefined ? undefined : makeRef(storageKey);
      },
      async list(
        query?: string | ResourceQuery
      ): Promise<{ items: ProjectedResourceRef<JsonObject>[]; nextCursor?: string }> {
        // The app's `search` does the filtering; nothing is listed and discarded.
        // A bare string is `{ search }` shorthand.
        const q: ResourceQuery = typeof query === "string" ? { search: query } : query ?? {};
        const { hits, nextCursor } = await searchProjectedRecords<JsonObject>(extConfig, q, externalCtx());
        const admitted = hits.filter((hit) => ownerKeyAdmits(extConfig, hit.storageKey, options.actorUserId));
        const items = admitted.map((hit) => {
          // Seed the cache so the ref's synchronous `.state` resolves.
          cache.set(hit.storageKey, hit.state);
          return makeRef(hit.storageKey);
        });
        return nextCursor === undefined ? { items } : { items, nextCursor };
      },
    };
  }

  // Dual-registered aliases collapse to one storage key, so they share state.
  const storageKeys = resourceStorageKeys(configs);

  for (const [resourceName, config] of Object.entries(configs)) {
    if (isProjectedResourceCollection(config)) {
      handles[resourceName] = createExternalCollectionHandle(
        config as unknown as ProjectedResourceCollectionConfig & ResourceCollectionConfig
      ) as unknown as ResourceCollectionRef<JsonObject>;
      continue;
    }
    if (isCollectionConfig(config)) {
      const nsConfig = config;
      // Storage key → last access timestamp, for LRU eviction.
      const lruAccess = new Map<string, number>();

      /** Populated hook context for a lifecycle callback on one instance key. */
      const hookCtx = (storageKey: string): CollectionHookContext => ({
        log: (_message: string) => {
          // Discarded: no logger is wired here.
        },
        scopeType: options.scope,
        scopeId: options.scopeId,
        cell: options.cellOf(storageKey),
        orgId: options.orgId,
      });

      // Prefix for this collection's list/count reads (e.g. "files/").
      const nsPatternPrefix = getPatternPrefix(nsConfig.pattern);
      const nsCollectionKeyPrefix = nsPatternPrefix === "" ? "" : `${nsPatternPrefix}/`;
      // Record an eager collection read as a cache hit. Lazy collections are
      // skipped because their wrapper records the read itself.
      const recordEagerRead = (
        accessor: ResourceLoadRecord["accessor"],
        storageKey: string
      ): void => {
        if (!isTraceObservabilityEnabled()) return; // zero work per read when off
        if (nsConfig.prefetchMode === "lazy") return;
        options.recordResourceLoad?.({
          storageKey,
          scope: options.scope as ResourceLoadRecord["scope"],
          // All instances share the stage that loaded their prefix.
          source: options.resolveEagerSource?.(nsCollectionKeyPrefix) ?? "action-eager",
          durationMs: 0,
          cacheHit: true,
          accessor
        });
      };

      // Candidate keys come from the store's index, or from `scan` when the store
      // keeps none. Each is then read as `get` reads it and re-checked against its
      // row, so a stale entry, a row this request changed and a key it deleted are
      // never returned.
      const findRows = async (
        indexName: string,
        value: ResourceIndexValue,
        scan: () => Promise<ResourceRef<JsonObject>[]>,
        page?: ResourceFindPage
      ): Promise<ResourceFoundPage<JsonObject>> => {
        const index = declaredIndexes(nsConfig).find((declared) => declared.name === indexName);
        if (index === undefined) {
          throw new Error(`Collection "${nsConfig.pattern}" declares no index "${indexName}"`);
        }
        if (page !== undefined && !(Number.isInteger(page.limit) && page.limit > 0)) {
          throw new Error(`Collection "${nsConfig.pattern}": a page's limit must be a positive integer, got ${page.limit}`);
        }
        const wanted = canonicalIndexValue(value);
        if (wanted === undefined) return { entries: [] };
        const keyPage: ResourceIndexPage | undefined =
          page === undefined
            ? undefined
            : { limit: page.limit, order: page.order ?? "asc", ...(page.after !== undefined ? { after: page.after } : {}) };
        const admits = (key: string) =>
          matchesPattern(nsConfig.pattern, key) && ownerKeyAdmits(nsConfig, key, options.actorUserId);
        const indexed = await options.findIndexedKeys?.(nsConfig, index, wanted, keyPage);
        let candidates: string[];
        if (indexed === undefined) {
          candidates = (await scan()).map((row) => row.path);
        } else {
          // Fence before loading: a refused key must not reach this request's
          // cache, which other readers share.
          candidates = indexed.filter(admits);
          // A page the fence emptied must not end the walk or return a refused key
          // as its cursor: read on until the page is full or the index runs out.
          let read = indexed;
          while (keyPage !== undefined && candidates.length < keyPage.limit && read.length >= keyPage.limit) {
            read = (await options.findIndexedKeys?.(nsConfig, index, wanted, { ...keyPage, after: read[read.length - 1]! })) ?? [];
            candidates.push(...read.filter(admits));
          }
          if (keyPage !== undefined) candidates = candidates.slice(0, keyPage.limit);
          const lazyLoad = options.lazyLoad;
          if (lazyLoad !== undefined) await Promise.all(candidates.map((key) => lazyLoad.getInstance(key)));
        }
        const resources = options.readResources();
        const found = candidates.filter((key) => {
          const state = resources[key];
          return state !== undefined && canonicalIndexValues(index.value(key, state)).includes(wanted);
        });
        const toRef = (key: string) => createNamespaceInstanceRef(key, nsConfig, hookCtx(key));
        if (keyPage === undefined) return { entries: [...found].sort().map(toRef) };
        // The index's page is the page; a scan's hits are paged here.
        const keys = indexed === undefined ? pageOfKeys(found, keyPage) : pageOfKeys(found, { ...keyPage, after: undefined });
        // More may remain when the read filled its page, whatever the re-check
        // dropped.
        const read = indexed === undefined ? keys : candidates;
        const next = read.length >= keyPage.limit ? read[read.length - 1] : undefined;
        return { entries: keys.map(toRef), ...(next !== undefined ? { next } : {}) };
      };

      const nsHandle: ResourceCollectionRef<JsonObject> = {
        pattern: nsConfig.pattern,
        scope: options.scope,
        config: nsConfig,

        async get(key: string | Record<string, string>): Promise<ResourceRef<JsonObject>> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);
          // The prefix cache also holds nested keys that a single-segment pattern
          // does not match.
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }
          const resources = options.readResources();
          if (!(storageKey in resources)) {
            throw new Error(`Resource instance "${storageKey}" not found in collection "${nsConfig.pattern}"`);
          }
          recordEagerRead("get", storageKey);
          lruAccess.set(storageKey, Date.now());
          return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
        },

        async getOptional(key: string | Record<string, string>): Promise<ResourceRef<JsonObject> | undefined> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);
          if (!matchesPattern(nsConfig.pattern, storageKey)) return undefined;
          const resources = options.readResources();
          if (!(storageKey in resources)) {
            return undefined;
          }
          recordEagerRead("getOptional", storageKey);
          lruAccess.set(storageKey, Date.now());
          return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
        },

        async create(
          key: string | Record<string, string>,
          initial?: Partial<JsonObject>,
          createOptions?: { replace?: boolean }
        ): Promise<ResourceRef<JsonObject>> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);

          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }

          const resources = options.readResources();
          const exists = storageKey in resources;
          const replace = createOptions?.replace === true;

          // `exists` is this context's cached view, so it drives only the cap and
          // the hook choice below. Whether a row is live is the store's answer.
          //
          // The cap refuses here, but eviction waits until the write commits: a
          // create that loses its race must not have removed another instance.
          let evictionNeeded: "lru" | "oldest" | undefined;
          if (!exists) {
            const currentCount = countInstances(nsConfig.pattern, resources);
            if (nsConfig.maxInstances !== undefined && currentCount >= nsConfig.maxInstances) {
              const eviction = nsConfig.eviction ?? "none";
              if (eviction === "none") {
                throw new Error(
                  `Namespace "${nsConfig.pattern}" has reached maxInstances (${nsConfig.maxInstances})`
                );
              }
              evictionNeeded = eviction;
            }
          }

          // Schema defaults fill missing fields. With `stampOrgId`, the named org
          // is held out of the parse and judged by `applyStampedOrgId` in the
          // mutator, against the row the write lands on.
          const stampOrg = nsConfig.stampOrgId === true;
          const { orgId: namedOrg, ...unstamped } = initial ?? {};
          const parsed = parseResourceWriteState(
            nsConfig.stateSchema,
            stampOrg ? unstamped : (initial ?? {}),
            storageKey
          );
          let state = parsed;

          // Cloned, so hook code that caches or mutates it cannot reach store
          // internals.
          const prevState = exists
            ? (cloneValue(resources[storageKey] as JsonObject) as JsonObject)
            : undefined;

          // `create` is terminal on conflict, so a loser raises already-exists
          // instead of overwriting the winner. `replace` overwrites
          // unconditionally, except on a `writable: false` collection, where it
          // stays create-if-absent and a live row is a read-only refusal.
          const replaceIntent = replace && nsConfig.writable !== false;
          try {
            await options.mutateResourceKey(
              storageKey,
              (current) => {
                // A replace of a live row is an update, judged against `current`.
                if (stampOrg) {
                  state = applyStampedOrgId(
                    namedOrg == null ? parsed : { ...parsed, orgId: namedOrg },
                    replaceIntent && exists ? current : undefined,
                    options.orgId,
                    storageKey
                  ) as JsonObject;
                }
                return state;
              },
              { intent: replaceIntent ? "replace" : "create" }
            );
          } catch (err) {
            if (replace && !replaceIntent && err instanceof ResourceAlreadyExistsError) {
              throw readOnlyRefusal(`Resource "${storageKey}" is read-only`);
            }
            throw err;
          }

          lruAccess.set(storageKey, Date.now());

          // A create-if-absent write that succeeded proves no row existed, even
          // when this context still had a deleted one cached. Only an unconditional
          // replace has to rely on the cached view.
          const wasUpdate = replaceIntent && exists;

          // The new key is the most recently accessed and the last inserted, so
          // neither policy selects it.
          if (evictionNeeded !== undefined) {
            try {
              await evictInstance(
                nsConfig,
                options.readResources(),
                evictionNeeded,
                lruAccess,
                deleteNamespaceInstance,
                hookCtx,
                options.onResourceChanged
              );
            } catch (err) {
              // Another context replaced or deleted the victim. The create has
              // already committed, so this is not its failure: eviction is best
              // effort, and concurrent creates can exceed the cap anyway.
              if (
                !(err instanceof ConcurrentModificationError) &&
                !(err instanceof ResourceDeletedError)
              ) {
                throw err;
              }
            }
          }

          if (wasUpdate) {
            if (nsConfig.onInstanceUpdated) {
              await nsConfig.onInstanceUpdated(storageKey, state, prevState ?? {}, hookCtx(storageKey));
            }
            await options.onResourceChanged?.(storageKey, "updated", await liveProjection(nsConfig, state), { state, prevState, evicted: false });
          } else {
            if (nsConfig.onInstanceCreated) {
              await nsConfig.onInstanceCreated(storageKey, state, hookCtx(storageKey));
            }
            await options.onResourceChanged?.(storageKey, "created", await liveProjection(nsConfig, state), { state, prevState: undefined, evicted: false });
          }

          return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
        },

        async getOrCreate(
          key: string | Record<string, string>,
          initial?: Partial<JsonObject>
        ): Promise<ResourceRef<JsonObject>> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }
          const resources = options.readResources();
          if (storageKey in resources) {
            lruAccess.set(storageKey, Date.now());
            return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
          }
          try {
            return await nsHandle.create(key, initial);
          } catch (err) {
            // Another context created the instance, or this one never loaded it,
            // so take the "get" half. The conflict already put the winner's state
            // in the cache.
            if (!(err instanceof ResourceAlreadyExistsError)) throw err;
            lruAccess.set(storageKey, Date.now());
            return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
          }
        },

        async upsert(
          key: string | Record<string, string>,
          update: Partial<JsonObject>,
          createOnly?: Partial<JsonObject>
        ): Promise<ResourceRef<JsonObject>> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);

          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }

          // The merge runs inside the mutator, so a CAS retry re-merges `update`
          // over the winner's state.
          const patchExisting = async (): Promise<ResourceRef<JsonObject>> => {
            let committed = false;
            let reported!: JsonObject;
            let postState: JsonObject = {};

            // Enter this key's write chain, or concurrent upserts in this context
            // contend and can exhaust the retry budget. The seed is read inside it,
            // after the prior write committed. Hooks fire after the slot is
            // released: a reactive block that patches this key would otherwise
            // deadlock.
            await serializeResourceWrite(storageKey, async () => {
              const seed = (options.readResources()[storageKey] ?? {}) as JsonObject;
              const result = await persistNamespaceInstanceState(
                storageKey,
                nsConfig,
                (current) => updateObjectState(current, update),
                seed
              );
              committed = result.committed;
              // The basis the write landed on, which differs from what this caller
              // read after a retry. Cloned because hook code may mutate it.
              reported = cloneValue(result.previousState) as JsonObject;
              postState = (options.readResources()[storageKey] as JsonObject | undefined) ?? {};
            });

            lruAccess.set(storageKey, Date.now());
            if (!committed) {
              return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
            }
            if (nsConfig.onInstanceUpdated) {
              await nsConfig.onInstanceUpdated(storageKey, postState, reported, hookCtx(storageKey));
            }
            await options.onResourceChanged?.(storageKey, "updated", await liveProjection(nsConfig, postState), { state: postState, prevState: reported, evicted: false });
            return createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey));
          };

          if (storageKey in options.readResources()) {
            return patchExisting();
          }

          // `update` wins over `createOnly` on overlapping keys.
          const initial = { ...(createOnly ?? {}), ...update };
          try {
            return await nsHandle.create(key, initial);
          } catch (err) {
            // Another context created the instance, so apply `update` as a patch.
            // `createOnly` is dropped: this call did not create it. The conflict
            // already put the winner's state in the cache.
            if (!(err instanceof ResourceAlreadyExistsError)) throw err;
            return patchExisting();
          }
        },

        async list(prefix?: string): Promise<ResourceRef<JsonObject>[]> {
          recordEagerRead("list", nsCollectionKeyPrefix);
          const resources = options.readResources();
          const instances: ResourceRef<JsonObject>[] = [];

          for (const storageKey of Object.keys(resources)) {
            if (!matchesPattern(nsConfig.pattern, storageKey)) continue;
            if (prefix !== undefined) {
              const nsPrefix = getPatternPrefix(nsConfig.pattern);
              const fullPrefix = nsPrefix.length > 0 ? `${nsPrefix}/${prefix}` : prefix;
              if (!storageKey.startsWith(fullPrefix)) continue;
            }
            instances.push(createNamespaceInstanceRef(storageKey, nsConfig, hookCtx(storageKey)));
          }

          return instances;
        },

        async findBy(index: string, value: ResourceIndexValue): Promise<ResourceRef<JsonObject>[]> {
          return (await findRows(index, value, () => nsHandle.list())).entries;
        },

        async findPage(index: string, value: ResourceIndexValue, page: ResourceFindPage): Promise<ResourceFoundPage<JsonObject>> {
          return findRows(index, value, () => nsHandle.list(), page);
        },

        async delete(key: string | Record<string, string>): Promise<void> {
          const storageKey = resolveCollectionKey(nsConfig.pattern, key);
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }
          if (nsConfig.writable === false) {
            throw readOnlyRefusal(`Resource "${storageKey}" is read-only`);
          }
          const resources = options.readResources();

          // The reactive `deleted` payload carries this as `prevState`.
          const deletedPrevState = cloneValue(
            (resources[storageKey] ?? {}) as JsonObject
          ) as JsonObject;

          // Terminal on conflict, so a delete chosen from a stale snapshot cannot
          // tombstone the row that replaced it. `deleted` is false when there was
          // no row to remove.
          const deleted = await deleteNamespaceInstance(storageKey);
          if (!deleted) return;
          lruAccess.delete(storageKey);

          if (nsConfig.onInstanceDeleted) {
            await nsConfig.onInstanceDeleted(storageKey, hookCtx(storageKey));
          }

          // A live collection streams the delete with a `null` delta, so the client
          // drops the item without a refetch.
          await options.onResourceChanged?.(
            storageKey,
            "deleted",
            nsConfig.client?.live === true ? { delta: null } : undefined,
            { state: undefined, prevState: deletedPrevState, evicted: false }
          );
        },

        async count(): Promise<number> {
          recordEagerRead("count", nsCollectionKeyPrefix);
          const resources = options.readResources();
          return countInstances(nsConfig.pattern, resources);
        }
      };

      // A lazy collection holds only a partial cache, so load before each read.
      if (nsConfig.prefetchMode === "lazy" && options.lazyLoad !== undefined) {
        const lazyLoad = options.lazyLoad;
        const nsPrefix = getPatternPrefix(nsConfig.pattern);
        const collectionKeyPrefix = nsPrefix === "" ? "" : `${nsPrefix}/`;
        const ensureInstance = (key: string | Record<string, string>): Promise<LazyLoadOutcome> =>
          lazyLoad.getInstance(resolveCollectionKey(nsConfig.pattern, key));
        // A scoped `list(prefix)` loads only that sub-tree, so one caller's read
        // never pulls its siblings' rows and content into memory.
        const ensurePrefix = (prefix?: string): Promise<LazyLoadOutcome> =>
          lazyLoad.getByPrefix(`${collectionKeyPrefix}${prefix ?? ""}`);
        // `nsHandle` records nothing for a lazy collection, so record here.
        const recordLazyRead = (
          accessor: ResourceLoadRecord["accessor"],
          keyOrPrefix: string,
          outcome: LazyLoadOutcome
        ): void => {
          if (!isTraceObservabilityEnabled()) return; // zero work per read when off
          options.recordResourceLoad?.({
            storageKey: keyOrPrefix,
            scope: options.scope as ResourceLoadRecord["scope"],
            source: "lazy",
            durationMs: outcome.durationMs,
            cacheHit: !outcome.fetched,
            accessor
          });
        };

        const lazyHandle: ResourceCollectionRef<JsonObject> = {
          pattern: nsConfig.pattern,
          scope: options.scope,
          config: nsConfig,
          async get(key: string | Record<string, string>): Promise<ResourceRef<JsonObject>> {
            const outcome = await ensureInstance(key);
            recordLazyRead("get", resolveCollectionKey(nsConfig.pattern, key), outcome);
            return nsHandle.get(key);
          },
          async getOptional(
            key: string | Record<string, string>
          ): Promise<ResourceRef<JsonObject> | undefined> {
            const outcome = await ensureInstance(key);
            recordLazyRead("getOptional", resolveCollectionKey(nsConfig.pattern, key), outcome);
            return nsHandle.getOptional(key);
          },
          async list(prefix?: string): Promise<ResourceRef<JsonObject>[]> {
            const outcome = await ensurePrefix(prefix);
            recordLazyRead("list", `${collectionKeyPrefix}${prefix ?? ""}`, outcome);
            return nsHandle.list(prefix);
          },
          async count(): Promise<number> {
            const outcome = await ensurePrefix();
            recordLazyRead("count", collectionKeyPrefix, outcome);
            return nsHandle.count();
          },
          async findBy(index: string, value: ResourceIndexValue): Promise<ResourceRef<JsonObject>[]> {
            return (await findRows(index, value, () => lazyHandle.list())).entries;
          },
          async findPage(index: string, value: ResourceIndexValue, page: ResourceFindPage): Promise<ResourceFoundPage<JsonObject>> {
            return findRows(index, value, () => lazyHandle.list(), page);
          },
          async create(
            key: string | Record<string, string>,
            initial?: Partial<JsonObject>,
            createOptions?: { replace?: boolean }
          ): Promise<ResourceRef<JsonObject>> {
            await ensureInstance(key);
            return nsHandle.create(key, initial, createOptions);
          },
          async getOrCreate(
            key: string | Record<string, string>,
            initial?: Partial<JsonObject>
          ): Promise<ResourceRef<JsonObject>> {
            await ensureInstance(key);
            return nsHandle.getOrCreate(key, initial);
          },
          async upsert(
            key: string | Record<string, string>,
            update: Partial<JsonObject>,
            createOnly?: Partial<JsonObject>
          ): Promise<ResourceRef<JsonObject>> {
            await ensureInstance(key);
            return nsHandle.upsert(key, update, createOnly);
          },
          async delete(key: string | Record<string, string>): Promise<void> {
            await ensureInstance(key);
            return nsHandle.delete(key);
          }
        };

        handles[resourceName] = fenceOwnerKeys(
          lazyHandle,
          options.actorUserId,
        ) as unknown as ResourceRef<JsonObject>;
        continue;
      }

      handles[resourceName] = fenceOwnerKeys(
        nsHandle,
        options.actorUserId,
      ) as unknown as ResourceRef<JsonObject>;
      continue;
    }

    // --- Single resource ---
    // The storage key may differ from the accessor when the ref is also
    // registered under another alias.
    const storageKey = storageKeys[resourceName] ?? resourceName;

    const readState = (): JsonObject =>
      cloneValue(
        options.readResources()[storageKey] ??
          normalizeResourceDefault(config)
      );

    // Runs after the write lock is released, with the state captured at write
    // time, so a `reactTo` block may patch this same resource without
    // deadlocking. Every committed change reaches the seam, and the handler
    // decides who hears it; only a `client.live` resource computes a delta.
    const notifySingleChange = async (prev: JsonObject, post: JsonObject): Promise<void> => {
      const projection =
        config.client?.live === true
          ? await liveProjection(config, post)
          : undefined;
      await options.onResourceChanged?.(
        storageKey,
        "updated",
        projection,
        { state: post, prevState: prev, evicted: false }
      );
    };

    handles[resourceName] = {
      path: storageKey,
      scope: options.scope,
      uri: `${options.scope}/${storageKey}`,
      config,
      get state() {
        return readState();
      },
      ...stateVerbs(
        storageKey,
        readState,
        (mutate, seed, deferWriteError) =>
          persistResourceState(storageKey, config, mutate, seed, deferWriteError),
        notifySingleChange
      ),
      getOrPatchState(key: string, compute: () => JsonValue | Promise<JsonValue>): Promise<JsonValue> {
        return singleFlightGetOrPatch(storageKey, readState, handles[resourceName] as ResourceRef<JsonObject>, key, compute);
      },
      ...contentVerbs(storageKey, resourceName, config, readState)
    };

    // Edge writes go through this ref's own state, so they persist and notify
    // like any other state write.
    if (config.edges) {
      (handles[resourceName] as { edges?: unknown }).edges = createResourceEdgeApi(
        handles[resourceName] as never,
        config.edges === true ? {} : config.edges
      );
    }
  }

  return {
    ...(handles as TResources),
    get(name) {
      const handle = handles[String(name)];
      if (handle === undefined) {
        throw new Error(`Resource "${String(name)}" is not registered`);
      }

      return handle as TResources[keyof TResources];
    },
    list() {
      return Object.values(handles) as Array<TResources[keyof TResources]>;
    }
  } as ResourceRegistry<TResources>;
}

/**
 * How many instances of `pattern` a scope holds, whoever owns them. A
 * collection's `maxInstances` cap counts these.
 */
export function countInstances(
  pattern: string,
  resources: Record<string, unknown>
): number {
  let count = 0;
  for (const key of Object.keys(resources)) {
    if (matchesPattern(pattern, key)) count++;
  }
  return count;
}

async function evictInstance(
  nsConfig: ResourceCollectionConfig,
  resources: Record<string, JsonObject>,
  policy: "lru" | "oldest",
  lruAccess: Map<string, number>,
  deleteInstance: (key: string) => Promise<boolean>,
  hookCtx: (storageKey: string) => CollectionHookContext,
  // Called with `evicted: true`, so a reactive `deleted` binding can tell an
  // eviction from an explicit delete.
  onResourceChanged?: (
    resourcePath: string,
    changeType: ResourceSeamChangeType,
    projection?: { delta: JsonValue },
    change?: ResourceChangeDelta
  ) => void | Promise<void>
): Promise<void> {
  const keys = Object.keys(resources).filter((k) =>
    matchesPattern(nsConfig.pattern, k)
  );

  if (keys.length === 0) return;

  let evictKey: string;
  if (policy === "lru") {
    evictKey = keys.reduce((oldest, key) => {
      const oldestTime = lruAccess.get(oldest) ?? 0;
      const keyTime = lruAccess.get(key) ?? 0;
      return keyTime < oldestTime ? key : oldest;
    }, keys[0]!);
  } else {
    // First key in insertion order.
    evictKey = keys[0]!;
  }

  // The reactive `deleted` payload carries this as `prevState`.
  const evictedPrevState = cloneValue(resources[evictKey] as JsonObject) as JsonObject;

  // The victim was chosen from this context's cache, so the delete is version
  // conditional: a stale choice must not tombstone the row that replaced it.
  const deleted = await deleteInstance(evictKey);
  if (!deleted) return;
  lruAccess.delete(evictKey);

  if (nsConfig.onInstanceDeleted) {
    await nsConfig.onInstanceDeleted(evictKey, hookCtx(evictKey));
  }

  // A live collection streams evictions like an explicit `delete()`.
  await onResourceChanged?.(
    evictKey,
    "deleted",
    nsConfig.client?.live === true ? { delta: null } : undefined,
    { state: undefined, prevState: evictedPrevState, evicted: true }
  );
}

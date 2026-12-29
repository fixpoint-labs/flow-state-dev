/**
 * Per-scope resource registry construction and resource normalization helpers.
 *
 * `createScopeResourceRegistry` builds the `ResourceRegistry` for a single
 * scope (session/user/org), handling static resources, collection refs with
 * LRU eviction, lazy-load wrappers, and lifecycle hooks. The normalization
 * and load helpers are used by both the registry and the main execution
 * context assembly to initialize per-scope caches.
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

// FIX-739.
/**
 * The internal mutation-seam change vocabulary, also the client
 * `resource_change` wire format. Distinct from the author-facing *reactive*
 * kinds (`created` / `deleted` / `stateUpdated` / `contentUpdated`): a content
 * write fires the seam as `"updated"` with a {@link ResourceChangeDelta.contentWrite}
 * marker, and the reactive dispatcher maps it to the `contentUpdated` reactive
 * kind. Keeping this vocabulary stable means content reactions add no client
 * wire change.
 */
export type ResourceSeamChangeType = "created" | "updated" | "deleted";

// FIX-751; FIX-843.
/**
 * The change descriptor a mutation threads to `onResourceChanged` as
 * its 4th arg, used by the reactive dispatcher to build the reactive payload.
 * `state` is the post-mutation state (omit for `deleted`); `prevState` the
 * pre-mutation state (omit for `created`); `evicted` is `true` only for a
 * capacity-driven removal. `contentWrite` is set by `writeContent()`
 * (which carries no state delta) so the dispatcher routes to
 * `reactTo.contentUpdated` rather than `reactTo.stateUpdated`. Declared once here
 * and imported type-only by the dispatcher and the execution context so the
 * shape can't drift.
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

// --- Delta verbs (`incState` / `pushState`) -------------------------------
//
// Two more mutator bodies handed to the write path resources already use.
// Nothing new sits underneath them and nothing on the store interface changes.

/**
 * What a delta mutator decided for one attempt: the state to write, or a
 * refusal that is not yet final.
 */
type DeltaOutcome =
  | { ok: true; next: JsonObject }
  | { ok: false; error: FlowError };

/**
 * Name the kind of a stored JSON value, for the refusal message. Only ever
 * called on a value already known to be neither absent nor `null` — those are
 * a field's empty state, not a wrong kind.
 */
function describeJsonType(value: JsonValue): string {
  return Array.isArray(value) ? "array" : typeof value;
}

function refuseDelta(message: string): { ok: false; error: FlowError } {
  return {
    ok: false,
    // A CONFIRMED wrong-typed refusal is a caller error that retrying cannot
    // fix — the value's type is what it is on the row we committed against.
    error: new FlowError(message, { code: "resource_delta_refused", retryable: false })
  };
}

/**
 * The refusal every `writable: false` write throws, single resource or
 * collection. Non-retryable: it is a configuration error, and a retry would
 * re-run the whole block and replay its side effects.
 */
function readOnlyRefusal(message: string): FlowError {
  return new FlowError(message, { code: "resource_read_only", retryable: false });
}

// FIX-965.
/**
 * Read a state field as an OWN property (the own-property guard, applied here).
 *
 * `current[field]` on a plain object falls through to `Object.prototype` for a
 * field the object does not own, so `constructor`, `toString`, `valueOf` and
 * `hasOwnProperty` come back as functions and `__proto__` as an object. The
 * guards below read "absent" as a field's empty state, so a bare lookup turns
 * the most ordinary write there is — a first touch — into a wrong-kind refusal.
 * State field names come from the caller (`incState({ [providerName]: 1 })`),
 * so this is reachable, not theoretical. Same shape as `ownTask` in the task
 * collection and `keyedRouter` in core.
 */
function ownField(current: JsonObject, field: string): JsonValue | undefined {
  return Object.hasOwn(current, field) ? current[field] : undefined;
}

/**
 * Write a state field as an OWN property.
 *
 * `next[field] = value` is a phantom write when `field` is `"__proto__"`: it
 * sets the object's prototype instead of creating an own property, so the
 * delta reports success and stores nothing. `defineProperty` always creates or
 * updates an own data property, matching plain-object semantics for every
 * other key. (A computed key in an object literal is already safe, but relying
 * on that distinction leaves the next simplifying edit free to reintroduce the
 * bug — so both delta mutators write through here.)
 */
function setOwnField(target: JsonObject, field: string, value: JsonValue): void {
  Object.defineProperty(target, field, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
}

// BP-023.
/**
 * `incState`'s mutator body: add each delta to its field.
 *
 * Builds a fresh object and returns it only once every field passed, so a
 * multi-field call with one wrong-typed field applies none of it. An absent or
 * `null` field is that field's empty state (state fields are declared
 * `.nullable().default(null)`, so an untouched counter reads as `null`), not a
 * wrong kind of value — it starts from `0`.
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
    // The check is on the RESULT, not the delta: a non-finite delta always
    // yields a non-finite result, and only a result check catches an overflow
    // from two finite operands (`Number.MAX_VALUE * 2`). `z.number()` accepts
    // ±Infinity, so the write-path schema parse does not catch this — and
    // every adapter stores state as JSON, which would write `null` in its
    // place (FIX-1266).
    if (!Number.isFinite(result)) {
      return refuseDelta(
        `Resource "${label}" incState result for "${field}" is not finite (${String(result)})`
      );
    }

    setOwnField(next, field, result);
  }

  return { ok: true, next };
}

/**
 * `pushState`'s mutator body: append one value to an array-valued field.
 * An absent or `null` field starts from `[]` — first touch, not a wrong type.
 */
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
 * A write mutator's way of saying "store nothing" — returned in place of a next
 * state so the value reaching the CAS driver is the basis that attempt was
 * handed, byte for byte and **unparsed**.
 *
 * Returning `current` instead does not survive the persist helpers, and that is
 * the whole reason this sentinel exists. Both helpers wrap their mutator in
 * `parseResourceWriteState`, whose job on the write path is to NORMALIZE — and
 * normalizing is a rewrite. A schema that fills a `.default()` the stored row
 * lacks, strips an undeclared key, or coerces a retired value turns an
 * untouched basis into a different object, and then:
 *
 *  - the driver no longer sees a deep-equal no-op, so it persists the rewritten
 *    row and bumps the version — and only afterwards does `runDeltaWrite` throw
 *    the refusal. The call reports "refused" while the stored value moved.
 *  - or the parse REJECTS the cached row and throws from inside the mutator,
 *    which `runResourceCAS` calls unguarded — terminal before any conflict is
 *    observed, never refreshing, never re-running. That is the exact failure the
 *    deferred refusal exists to prevent, re-entering through the parse.
 *
 * A refusal writes nothing, so there is nothing for the schema to normalize.
 * Non-refusing writes are unaffected: what actually gets stored is still parsed.
 */
const WRITE_UNCHANGED: unique symbol = Symbol("resource.write.unchanged");
type WriteUnchanged = typeof WRITE_UNCHANGED;

/**
 * A write mutator handed to {@link persistResourceState} or its collection
 * twin. May decline to produce a value ({@link WRITE_UNCHANGED}); only the
 * delta verbs do.
 */
type ResourceWriteMutator = (
  current: JsonObject
) => JsonObject | WriteUnchanged | Promise<JsonObject | WriteUnchanged>;

/**
 * Wrap a delta mutator so a refusal becomes terminal only against a CONFIRMED
 * basis — the row the write would actually have committed against.
 *
 * A refusal cannot simply throw from inside the mutator. `runResourceCAS` calls
 * the mutator UNGUARDED (`const next = await mutator(current)`) and reaches
 * `persist` only afterwards, so a throw propagates before any conflict is
 * observed: the driver never refreshes and never re-runs. A caller whose cached
 * value was replaced by another writer since would then fail terminally over a
 * value the store no longer holds.
 *
 * So a refusing attempt yields {@link WRITE_UNCHANGED}, which the persist
 * helpers turn back into the basis they were handed. The driver reads that as a
 * deep-equal no-op and *verifies* it — re-reading the live row and either
 * confirming our basis was the committed row (versions match, so the refusal
 * stands) or finding the key moved, in which case it refreshes and re-runs the
 * mutator against the winner's state with `refusal` reset for that attempt.
 * `refusal()` therefore reports the verdict of the LAST attempt only, and it is
 * set only where the driver verified the row it was judged against.
 *
 * The write-path SCHEMA parse needs the same treatment for the same reason, and
 * it is one line away from the refusal in the persist helpers. A delta computed
 * off a stale cached row can produce a result the schema rejects — `calls: 11`
 * against a `.max(10)` field — while the row it would actually commit against
 * makes the very same call valid. So the persist helpers hand a
 * {@link ValidationError} to `deferWriteError` instead of throwing it, and it
 * arrives here as one more verdict on this attempt's basis. A result that is
 * still invalid against the verified row throws exactly as before.
 *
 * Contention and deletion outcomes are unaffected: those throw from the driver
 * before this ever reports, keeping their existing retryability.
 */
function createDeltaMutator(apply: (current: JsonObject) => DeltaOutcome): {
  mutator: (current: JsonObject) => JsonObject | WriteUnchanged;
  refusal: () => FlowError | undefined;
  deferWriteError: (error: FlowError) => void;
} {
  let refusal: FlowError | undefined;
  return {
    mutator: (current) => {
      // Reset per attempt: a retry runs against a different row, which may no
      // longer mismatch. This runs before the persist helper's parse, so a
      // deferred schema failure from a previous attempt is cleared too.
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
 * Run one write mutator attempt and parse what it produced — the single place a
 * write result meets its `stateSchema`, shared by the single-resource and
 * collection-instance persist helpers.
 *
 * `deferWriteError` is supplied only by the delta verbs. With it, a schema
 * rejection hands the basis back untouched (the {@link WRITE_UNCHANGED} shape)
 * so the CAS driver verifies the row the result was judged against before the
 * failure becomes terminal; see {@link createDeltaMutator}. Without it — the
 * `patchState` / `setState` / `updateState` path — the parse throws exactly as
 * it always has. Nothing but a {@link ValidationError} is ever deferred.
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

// FIX-1545; BP-031.
/**
 * The `orgId` a write to a `stampOrgId` collection instance may store.
 * The organization is the server's to record, never the caller's.
 *
 *  - **New instance** (`basis` undefined): the executing run's org. Naming it is
 *    fine; naming any other throws.
 *  - **Update of a row that stores an org:** that org, always. Omitting it
 *    carries it forward; naming the same value is fine; naming another throws —
 *    an update never moves a row to another organization.
 *  - **Update of a legacy row with no org:** stays absent unless the caller
 *    names the executing run's own org. Naming any other throws.
 *
 * A throw happens inside the write mutator, before anything is persisted. A
 * {@link WRITE_UNCHANGED} refusal is left alone.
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

// FIX-701.
/**
 * Outcome of a lazy on-demand load. `fetched` is true only when a real store
 * round-trip occurred (false for a cache short-circuit); `durationMs` is the
 * wall time of that round-trip. The lazy collection accessor wrapper uses this
 * to record a resource-load (`cacheHit = !fetched`) tagged with the accessor
 * that triggered it.
 */
export type LazyLoadOutcome = { fetched: boolean; durationMs: number };

// FIX-688.
/**
 * On-demand loaders backing a scope's lazy collection accessors.
 * `getInstance` loads a single instance (state + content) into the per-scope
 * cache so the ref handed back reads synchronously; `getByPrefix` bulk-loads a
 * collection's prefix for `list`/`count`. Both single-flight and merge
 * cache-wins so a concurrent mutation is never clobbered by an in-flight read.
 */
export type ScopeLazyLoad = {
  getInstance(storageKey: string): Promise<LazyLoadOutcome>;
  getByPrefix(keyPrefix: string): Promise<LazyLoadOutcome>;
};

/**
 * The default state for a bare `stateSchema`, with no resource config around it.
 *
 * Deliberately not a wrapper over `normalizeResourceDefault`, despite the
 * similar `safeParse(undefined)` → `safeParse({})` ladder: there is no
 * `config.default` rung, the schema itself may be absent, and a rung that
 * parses to a non-object settles here (`asJsonObject` coerces to `{}`) rather
 * than falling through to the next rung as it does for a resource.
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
      // Bare strings resolve from the working directory; anchored paths
      // resolve relative to their declaring module first (see content-paths).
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
 * Resolve string and anchored-path `contentTemplate` values into parsed
 * `ResourceTemplate` objects in-place. Called once per execution context so
 * downstream code always sees a `ResourceTemplate`, never a raw path. Bare
 * strings resolve from the working directory; `AnchoredPath` values resolve
 * relative to their declaring module first (see `resolveContentPath`).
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
 * Load only the content a scope's declared resources reference. Fixed
 * resources resolve to a single storage key (`content.get`); collections
 * resolve to their pattern prefix (`content.getByPrefix`, where an empty
 * prefix loads every instance in the scope). A scope with no declared
 * resources issues no content read at all. The merged map seeds
 * `normalizeScopeResourceContent`, so undeclared keys never enter the
 * execution context.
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
    // FIX-858: projected collections are read-through — they hold no content in
    // FSD storage, so skip the getByPrefix scan (it would only scan the store
    // for nothing and undercut the no-copy guarantee).
    if (isProjectedResourceCollection(config)) continue;
    if (isCollectionConfig(config)) {
      const prefix = getPatternPrefix(config.pattern);
      // A non-empty static prefix targets the collection's `prefix/...`
      // namespace; an empty prefix (e.g. `[topic]/observations`) loads
      // every key in the scope.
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

// FIX-689.
/**
 * Load only the state a scope's declared resources reference, the
 * state-layer twin of `loadDeclaredScopeContent`. Fixed resources resolve to a
 * single storage key (`resourceState.get`); collections resolve to their
 * pattern prefix (`resourceState.getByPrefix`, where an empty prefix loads
 * every instance in the scope). A scope with no declared resources issues no
 * state read at all. The merged map seeds `normalizeScopeResources`, which
 * fills declared single-resource defaults and preserves loaded collection
 * instances — so undeclared keys never enter the execution context.
 */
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
    // FIX-858: projected collections are read-through — skip the store scan.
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

// FIX-688 Wave 1.
/**
 * Narrow a scope's declared resources to the flow-level,
 * non-lazy subset that loads at request start. Resources declared inside an
 * action's block tree load at action/block dispatch (Waves 2 & 3); lazy
 * resources load on first access. When `flowLevelKeys` covers every accessor
 * (the back-compat default), this returns the full set — preserving the
 * "load everything at request start" behaviour.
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
 * Fence owner keys on a collection handle.
 *
 * An owner-private collection sees only the session user's own rows, and an
 * owner-writes collection sees every owner's. Every other collection sees
 * none of any owner's rows, whatever this process registered. A fenced key is
 * absent for list, count and `getOptional`, and refused for `get` and every
 * write; the message does not say whether the row exists. The decision is
 * {@link ownerKeyAdmits}. Who may write an owner-writes row is judged where
 * the registry's writes meet the store, since a reader holds refs to it.
 * Every collection pattern has a wildcard or parameter segment, and so can
 * resolve onto a key with a segment beginning `~`, so every handle is wrapped.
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
     * Identifier of the concrete scope instance — `userId` for `"user"`,
     * `orgId` for `"org"`, `sessionId` for `"session"`. Threaded into
     * `CollectionHookContext.scopeId` so per-instance lifecycle hooks
     * can correlate mutations back to the owning entity.
     */
    scopeId: string;
    /**
     * The storage cell a concrete instance key is persisted under — the same
     * per-key ownership resolution the persisters use, so a key a narrower
     * overlapping collection owns reports that collection's cell. Surfaced to
     * lifecycle hooks as `CollectionHookContext.cell`, so a hook never
     * re-derives where its rows live.
     */
    cellOf: (storageKey: string) => string;
    configs: Record<string, ResourceConfig | ResourceCollectionConfig> | undefined;
    readResources: () => Record<string, JsonObject>;
    readResourceContent: () => Record<string, string>;
    // FIX-992, D10; FIX-744.
    /**
     * Drive one version-checked write to a single resource / collection-instance
     * state key.
     *
     * The registry hands over the op's **real mutator** rather than a finished
     * value, because that is the only thing a retry can usefully re-run. The
     * provider seeds a per-key container from the version this context observed,
     * runs the resource CAS driver, and on commit updates the live scope cache
     * IN PLACE (`cache[key] = value`) — never snapshotting and replacing the
     * whole map, so concurrent distinct-key writes still coexist.
     *
     * Resolves `committed: false` only for a **verified** no-op: the mutator's
     * output equalled the stored value at a re-read, confirmed version. Callers
     * gate change notifications on it.
     *
     * Rejects terminally — never after a silent overwrite — when the key was
     * deleted underneath a `mutate`, or when a `create` lost its race.
     */
    mutateResourceKey: (
      key: string,
      mutator: (current: JsonObject) => JsonObject | Promise<JsonObject>,
      opts?: {
        intent?: ResourceCASIntent;
        /**
         * The state this context reads for the key, used to seed the mutator's
         * first attempt. The registry supplies it because only the registry
         * knows a resource's declared default — a key absent from the durable
         * store still reads as its default, and a mutator handed a bare `{}`
         * instead would drop it. Retries ignore the seed and use the refreshed
         * store value, which needs no default.
         */
        seed?: JsonObject;
      }
    ) => Promise<{
      committed: boolean;
      /**
       * The state the committed attempt ran against. Differs from what the
       * caller read exactly when a retry happened, and it is what the change
       * hooks must report as `prevState` — the pre-race snapshot describes a
       * transition that never occurred.
       */
      previousState: JsonObject;
    }>;
    // FIX-992, D7.
    /**
     * Remove a single state key: version-conditional durable delete plus
     * in-place live-cache delete. Carries the version this context observed, so
     * a delete chosen from a stale snapshot conflicts instead of tombstoning a
     * newer generation. Rejects terminally on conflict.
     *
     * @returns `true` when a live row was tombstoned, `false` when there was
     * nothing to remove. Callers gate delete hooks and change events on it.
     */
    deleteResourceKey: (key: string) => Promise<boolean>;
    /** Persist a single resource's content body: durable per-key write plus in-place live-cache set. */
    persistResourceContentKey: (key: string, content: string) => Promise<void>;
    /** Remove a single resource's content body: durable per-key delete plus in-place live-cache delete. */
    deleteResourceContentKey: (key: string) => Promise<void>;
    // FIX-367.
    /** Replace a single resource's content with a file, as {@link persistResourceContentKey} does with text. */
    persistResourceFileKey: (key: string, file: ResourceFile) => Promise<void>;
    /** The file a single resource's content is in the store now, or `undefined` when it isn't one. */
    readResourceFileKey: (key: string) => Promise<ResourceFile | undefined>;
    // FIX-739.
    /**
     * Called after any resource mutation so the streaming layer can push change
     * events to clients. The optional `projection` carries the mutated
     * instance's projected `clientData` slice — populated only for resources
     * declaring `client.live: true` — so the change event ships an inline delta
     * the client merges without a refetch. Omitted for non-live
     * resources (the streaming layer falls back to a batched refetch) and for
     * `deleted` / content-only changes (nothing to project).
     */
    onResourceChanged?: (
      resourcePath: string,
      changeType: ResourceSeamChangeType,
      projection?: { delta: JsonValue },
      // FIX-751: change descriptor for the reactive dispatcher (see ResourceChangeDelta).
      // Awaitable so reactive blocks run inline within the mutating turn.
      change?: ResourceChangeDelta
    ) => void | Promise<void>;
    // FIX-688.
    /**
     * On-demand loaders for `prefetchMode: 'lazy'` collections. When
     * present, lazy collection accessors ensure the target instance/prefix is
     * loaded into the cache before delegating to the eager method body. Omitted
     * for scopes/contexts that don't support lazy loading (mock registries),
     * where a lazy collection falls back to the eager cache-only behaviour.
     */
    lazyLoad?: ScopeLazyLoad;
    // FIX-2532.
    /**
     * The candidate keys for a collection's `findBy`, from the
     * store's index (built first when the scope's index is not). A superset:
     * every key is re-checked against its row. Resolves `undefined` when the
     * store keeps no index entries, and is omitted for mock registries; in
     * both cases `findBy` scans the collection the way `list()` reads it.
     */
    findIndexedKeys?: (
      collection: ResourceCollectionConfig,
      index: DeclaredResourceIndex,
      value: string,
      page?: ResourceIndexPage
    ) => Promise<string[] | undefined>;
    // FIX-701.
    /**
     * Trace observability. `recordResourceLoad` pushes one load record
     * (gating + aggregation happen in the execution context); `resolveEagerSource`
     * tells an eager cache-hit read which wave paid for the prefetch. Both omitted
     * in mock/unit contexts, where reads are not recorded.
     */
    recordResourceLoad?: (rec: Omit<ResourceLoadRecord, "count">) => void;
    resolveEagerSource?: (keyOrPrefix: string) => ResourceLoadRecord["source"];
    /** Cross-scope template resolver, populated post-construction. */
    templateResolverRef?: { current: ((ref: string) => string | null) | null };
    // FIX-858; BP-031.
    /**
     * Trusted, server-derived context handed to a projected
     * collection's `read` / `search` backing hooks. Built by
     * `createExecutionContext` from the loaded session / scope identity
     * (`userId`/`orgId`/`tenantId`/`flowKind`/`signal`), never from caller
     * input. Omitted for scopes with no projected collections and for
     * mock registries — a fallback context is synthesized from `scope`/`scopeId`
     * when a read is attempted without one.
     */
    projectedResourceContext?: ProjectedResourceContext;
    // FIX-1442.
    /**
     * The organization this execution runs under, surfaced to collection
     * lifecycle hooks as `CollectionHookContext.orgId`. Server-derived.
     */
    orgId: string;
    /**
     * The session's user, when this registry is built for a run. The
     * owner-key fence uses it to serve each caller only their own owner-private
     * rows, and to let only the owner write an owner-writes row.
     */
    actorUserId?: string;
  }
): ResourceRegistry<TResources> {
  // An owner-writes row is readable by anyone the scope serves, so a reader
  // can hold a ref to another user's row and write through it. Every write
  // this registry makes meets the store through these callbacks, so the
  // owner rule is judged here, whichever handle, ref or eviction asked.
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
  // Null-prototype: keyed by author-supplied accessor names, and this is the
  // map `get()` below reads. On a plain `{}` an accessor of `__proto__` would
  // replace the map's prototype rather than add a key, and an accessor sharing
  // a name with an `Object.prototype` member would resolve to that builtin
  // instead of throwing "not registered".
  const handles = Object.create(null) as Record<
    string,
    ResourceRef<JsonObject> | ResourceCollectionRef<JsonObject>
  >;
  const configs = options.configs ?? {};

  // Serialize mutating writes per storage key. A resource write is a
  // read-modify-write (`prev = readState()` → persist the merge), and
  // `persistResourceKey` updates the in-request cache only AFTER awaiting the
  // store — so two concurrent writers to the SAME resource both read the
  // pre-write cache and the second clobbers the first's fields. Chaining each
  // mutation behind the prior one for that storage key makes every `prev` read
  // see the committed result, so parallel writers to distinct fields compose.
  // This is the single-resource analog of the FIX-744 distinct-key collection
  // fix. The stored tail swallows rejections so one failed write can't wedge the
  // chain; the caller still receives the real result/rejection.
  const resourceWriteChains = new Map<string, Promise<unknown>>();
  function serializeResourceWrite<T>(storageKey: string, run: () => Promise<T>): Promise<T> {
    const tail = resourceWriteChains.get(storageKey) ?? Promise.resolve();
    const result = tail.then(run, run);
    resourceWriteChains.set(storageKey, result.then(undefined, () => undefined));
    return result;
  }

  // Single-flight for `getOrPatchState`: concurrent misses on the same resource
  // field share one `compute()` rather than each firing its own (the `inflight`
  // map the old hand-rolled tool caches used). The compute still runs outside the
  // write lock, so distinct fields never block on each other's I/O; only an
  // identical concurrent miss waits. Cleared when the compute settles, so a later
  // call reads the now-stored value as a hit. Keyed by storage key + field,
  // joined on NUL because both halves are free-form and any printable
  // separator could appear inside one of them.
  //
  // The join is written as the escape sequence, never as a literal NUL byte:
  // git sniffs a file's first 8000 bytes for one and renders the whole file as
  // `Bin` if it finds it, which costs every reviewer the diff of this file.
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

  // FIX-739.
  /**
   * Compute the live projection payload for a mutation, or `undefined` when the
   * resource hasn't opted into `client.live`. Reuses `resolveClientData`
   * so the streamed delta is byte-identical to the slice the snapshot builder
   * would later send. A throwing `client.data` projection degrades to no delta
   * (the mutation already committed; the client falls back to a batched
   * refetch) rather than failing the mutation.
   *
   * Ordering: callers `await` this between persist and emit. For the common
   * `expose`/`exclude` projection it resolves synchronously, so emit order
   * matches persist order. A `client.data` function may be async; the client
   * merge is last-write-wins, so two *concurrent* mutations to the same
   * instance whose `data()` promises resolve out of order could surface a stale
   * delta. That requires concurrent writers on one instance — rare in practice;
   * sequential mutations (the norm) are always ordered.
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
   * Run a single resource's write through the CAS driver.
   *
   * `mutate` is the op's intent, not a finished value: it is re-run against
   * refreshed state on every retry, which is what lets two contexts patching
   * different fields both land instead of the second clobbering the first.
   * Schema parse happens inside the mutator so a retry re-validates too — and
   * only over a value the mutator actually produced. A mutator that yields
   * {@link WRITE_UNCHANGED} gets its basis back untouched; see that symbol for
   * what parsing an unchanged row costs. `deferWriteError` (delta verbs only)
   * routes a schema rejection through the same verified-basis path.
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
   * A stored-content ref's file verbs, one definition for a single resource and
   * a collection instance. The bytes are never cached: `readFile` asks the
   * store, so it answers with what the last run saved.
   */
  const fileVerbs = (
    storageKey: string,
    name: string,
    config: Pick<ResourceConfig, "writable" | "contentTemplate" | "contentTemplateRef">
  ) => ({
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

    // `stampOrgId`: judged against the CAS basis (so a retry is judged against
    // the winner's row). An update keeps the stored org and cannot name another.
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
    // Its content too, whether or not this run loaded it, and with no row
    // left: an earlier delete can have failed between the two.
    await options.deleteResourceContentKey(storageKey);
    return deleted;
  };

  /**
   * Create a ResourceRef for a collection instance at a given storage key.
   */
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

    // Post-write side effects (instance-updated hook + change/reactive dispatch)
    // for the three instance write ops. Runs AFTER the serialized write releases,
    // with the `post` snapshot captured at write time — so the write lock never
    // spans arbitrary hook/reactive execution, and a reactive block may patch this
    // same instance without the re-entrant write deadlocking behind the in-flight one.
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

    /**
     * The write wrapper for the delta verbs: same serialize → persist → notify
     * shape as the three mutators below, plus the confirmed-basis refusal that
     * {@link createDeltaMutator} defers to here.
     *
     * Deliberately not applied to `patchState` / `setState` / `updateState`:
     * routing the new verbs through one helper is what keeps this factory from
     * growing two more copies of the wrapper, and rewriting three working
     * mutators is a change no behaviour here needs.
     */
    const runDeltaWrite = async (
      apply: (current: JsonObject) => DeltaOutcome
    ): Promise<void> => {
      const { mutator, refusal, deferWriteError } = createDeltaMutator(apply);
      let prev!: JsonObject;
      let post!: JsonObject;
      let committed = false;
      await serializeResourceWrite(storageKey, async () => {
        const seed = readState();
        ({ committed, previousState: prev } = await persistNamespaceInstanceState(
          storageKey,
          nsConfig,
          mutator,
          seed,
          deferWriteError
        ));
        post = readState();
      });
      const refused = refusal();
      if (refused !== undefined) throw refused;
      if (committed) await notifyInstanceChange(prev, post);
    };

    const ref: ResourceRef<JsonObject> = {
      path: storageKey,
      scope: options.scope,
      uri: `${options.scope}/${storageKey}`,
      config: nsConfig as unknown as ResourceConfig,
      get state() {
        return readState();
      },
      async incState(increments): Promise<void> {
        await runDeltaWrite((current) =>
          applyIncrements(current, storageKey, increments as Record<string, number | undefined>)
        );
      },
      async pushState(field, value): Promise<void> {
        await runDeltaWrite((current) =>
          applyPush(current, storageKey, field, value as JsonValue)
        );
      },
      async patchState(updates: Partial<JsonObject>): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          ({ committed, previousState: prev } = await persistNamespaceInstanceState(
            storageKey,
            nsConfig,
            (current) => updateObjectState(current, updates),
            seed
          ));
          post = readState();
        });
        if (committed) await notifyInstanceChange(prev, post);
      },
      async setState(nextState: JsonObject): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          ({ committed, previousState: prev } = await persistNamespaceInstanceState(
            storageKey,
            nsConfig,
            () => nextState,
            seed
          ));
          post = readState();
        });
        if (committed) await notifyInstanceChange(prev, post);
      },
      async updateState(
        updater: (state: JsonObject) => JsonObject | Promise<JsonObject>
      ): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          // The driver hands the updater a clone of the state it is writing
          // against — refreshed on every retry — so an in-place mutation can
          // neither alias `prev` nor defeat the driver's no-op comparison, and
          // `prev` comes back as the basis the write actually landed on.
          ({ committed, previousState: prev } = await persistNamespaceInstanceState(
            storageKey,
            nsConfig,
            (current) => updater(current),
            seed
          ));
          post = readState();
        });
        if (committed) await notifyInstanceChange(prev, post);
      },
      getOrPatchState(key: string, compute: () => JsonValue | Promise<JsonValue>): Promise<JsonValue> {
        return singleFlightGetOrPatch(storageKey, readState, ref, key, compute);
      },
      async readContentRaw(): Promise<string | null> {
        if (isResourceTemplate(nsConfig.contentTemplate)) {
          return nsConfig.contentTemplate.source;
        }
        if (nsConfig.contentTemplateRef !== undefined) {
          const resolver = options.templateResolverRef?.current;
          if (!resolver) return null;
          return resolver(nsConfig.contentTemplateRef);
        }
        return contentTextOf(options.readResourceContent()[storageKey]) ?? null;
      },
      async readContent(): Promise<string | null> {
        if (isResourceTemplate(nsConfig.contentTemplate)) {
          return renderResourceTemplate(nsConfig.contentTemplate, readState());
        }
        if (nsConfig.contentTemplateRef !== undefined) {
          const resolver = options.templateResolverRef?.current;
          if (!resolver) {
            throw new Error(
              `Cannot resolve contentTemplateRef "${nsConfig.contentTemplateRef}" for collection instance "${storageKey}" — template resolver not available`
            );
          }
          const rawTemplate = resolver(nsConfig.contentTemplateRef);
          if (rawTemplate === null) return null;
          const template = parseResourceTemplate(rawTemplate);
          return renderResourceTemplate(template, readState());
        }
        return contentTextOf(options.readResourceContent()[storageKey]) ?? null;
      },
      async writeContent(content: string): Promise<void> {
        if (nsConfig.writable === false) {
          throw readOnlyRefusal(`Resource "${storageKey}" content is read-only`);
        }

        await options.persistResourceContentKey(storageKey, content);
        // A content write carries no state delta. Fire the seam as "updated" (so
        // the FIX-739 client projection refreshes unchanged) with a `contentWrite`
        // marker, which the reactive dispatcher maps to `reactTo.contentUpdated`
        // (FIX-843). Persist runs first, so the reaction reads the fresh body.
        await options.onResourceChanged?.(storageKey, "updated", undefined, { contentWrite: true });
      },
      ...fileVerbs(storageKey, storageKey, nsConfig)
    };

    // Attach the typed-edge API when the collection declared an `edges` slot,
    // so each instance ref carries `.edges` backed by its own state.
    if (nsConfig.edges) {
      (ref as { edges?: unknown }).edges = createResourceEdgeApi(
        ref as never,
        nsConfig.edges === true ? {} : nsConfig.edges
      );
    }

    return ref;
  }

  // FIX-858: build the read-only handle for a projected resource collection.
  // Instead of the store, `get`/`getOptional` route through the config's `read`
  // hook, validate the result through `stateSchema`, and cache it per request
  // (read-through memoization — no copy in FSD storage). Concurrent reads of the
  // same key single-flight through one `read` call. The resolved instance ref is
  // read-only: no mutators, no content-write.
  function createExternalCollectionHandle(
    extConfig: ProjectedResourceCollectionConfig & ResourceCollectionConfig
  ): ProjectedResourceCollectionRef<JsonObject> {
    const pattern = extConfig.pattern;
    const refScope = options.scope as ProjectedResourceContext["scope"];
    // Per-request read-through cache + single-flight, keyed by canonical storage
    // key. Holds only what this request read; never persisted.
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
        // Shared read+validate contract (throws on schema failure — §4.5). Feed
        // the app the pattern-normalized bare topic (not the caller's raw key),
        // so `.get("/AAPL")` and the HTTP route resolve the same record.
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
        // Reject out-of-pattern keys before hitting the app hook — a
        // single-level `positions/*` must not resolve `positions/AAPL/history`,
        // matching the item route's guard (the store-backed path is gated by
        // the prefix cache; the read-through path needs this explicit check).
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
        // Push the query DOWN to the app's `search` (no in-memory enumeration —
        // BP-033). A bare string is `{ search }` shorthand.
        const q: ResourceQuery = typeof query === "string" ? { search: query } : query ?? {};
        const { hits, nextCursor } = await searchProjectedRecords<JsonObject>(extConfig, q, externalCtx());
        const admitted = hits.filter((hit) => ownerKeyAdmits(extConfig, hit.storageKey, options.actorUserId));
        const items = admitted.map((hit) => {
          // Seed the per-request cache so each ref's synchronous `.state`
          // resolves against the searched state, exactly like a read-through get.
          cache.set(hit.storageKey, hit.state);
          return makeRef(hit.storageKey);
        });
        return nextCursor === undefined ? { items } : { items, nextCursor };
      },
    };
  }

  // Storage key for each accessor. Dual-registered aliases collapse to a
  // single canonical key so their state lives in one slot (FIX-591).
  const storageKeys = resourceStorageKeys(configs);

  for (const [resourceName, config] of Object.entries(configs)) {
    if (isProjectedResourceCollection(config)) {
      // --- Read-only projected collection (FIX-858): reads route through the
      // config's `read` hook, not the store. ---
      handles[resourceName] = createExternalCollectionHandle(
        config as unknown as ProjectedResourceCollectionConfig & ResourceCollectionConfig
      ) as unknown as ResourceCollectionRef<JsonObject>;
      continue;
    }
    if (isCollectionConfig(config)) {
      // --- Create collection ref ---
      const nsConfig = config;
      // LRU tracking: storageKey → last access timestamp
      const lruAccess = new Map<string, number>();

      /** Populated hook context for a lifecycle callback on one instance key. */
      const hookCtx = (storageKey: string): CollectionHookContext => ({
        log: (_message: string) => {
          // Hook log messages are available for debugging; runtime logger
          // integration is handled at a higher level when available.
        },
        scopeType: options.scope,
        scopeId: options.scopeId,
        cell: options.cellOf(storageKey),
        orgId: options.orgId,
      });

      // FIX-701: prefix for this collection's list/count reads (e.g. "files/").
      const nsPatternPrefix = getPatternPrefix(nsConfig.pattern);
      const nsCollectionKeyPrefix = nsPatternPrefix === "" ? "" : `${nsPatternPrefix}/`;
      // Record an eager collection read as a cache hit (the data is already in
      // the per-scope cache). Skipped for lazy collections — their wrapper
      // records the read itself with fetch/cache-hit detail, so recording here
      // too would double-count. No-op when no recorder is wired (mock contexts).
      const recordEagerRead = (
        accessor: ResourceLoadRecord["accessor"],
        storageKey: string
      ): void => {
        if (!isTraceObservabilityEnabled()) return; // zero work per read when off
        if (nsConfig.prefetchMode === "lazy") return;
        options.recordResourceLoad?.({
          storageKey,
          scope: options.scope as ResourceLoadRecord["scope"],
          // All instances of a collection share the wave that loaded its
          // prefix, so resolve the source from the prefix, not the instance key.
          source: options.resolveEagerSource?.(nsCollectionKeyPrefix) ?? "action-eager",
          durationMs: 0,
          cacheHit: true,
          accessor
        });
      };

      // `findBy`: candidate keys from the store's index, or from a scan of the
      // collection (`scan`, which reads what `list()` reads) when the store
      // keeps none. Every candidate is then read the way `get` reads it and
      // re-checked against its row, so a stale entry, a row this request
      // changed and a key it deleted are never returned. With `page`
      // (`findPage`), the index answers one page of keys and only those rows
      // are read; a scan pages what it read.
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
          // Fence before loading: a key the owner fence refuses never reaches
          // this request's cache, which other readers share.
          candidates = indexed.filter(admits);
          // A page the fence emptied must neither end the walk nor hand back a
          // refused key as its cursor: read on until the page holds `limit`
          // keys this actor may see, or the index runs out.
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
        // dropped. The cursor is a key the fence admitted, never one it refused.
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
          // A collection only addresses its own keys. The prefix cache holds
          // every row under the static prefix, including nested keys a
          // single-segment pattern does not match. The item route already
          // refuses those; this is the same check on the server-side read.
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }
          const resources = options.readResources();
          if (!(storageKey in resources)) {
            // Record nothing — a throwing get read no cached instance.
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
            // Absent instance read nothing from cache — no load record.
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

          // Validate that key matches pattern
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }

          const resources = options.readResources();
          const exists = storageKey in resources;
          const replace = createOptions?.replace === true;

          // No pre-read already-exists throw. `exists` is this context's cached
          // view, which a concurrent creator can invalidate between the check
          // and the write; the authoritative answer is the store's, and a
          // non-replace create asks for it by writing at "no live row" and
          // taking a conflict as terminal. `exists` still drives the advisory
          // decisions below (instance cap, created-vs-updated hook).

          // Check instance limits ONLY when adding a new instance. The replace
          // branch reuses an existing storage slot, so it can't push us over
          // maxInstances.
          //
          // The hard-cap refusal is decided here, because it destroys nothing.
          // The *eviction* is deliberately deferred until after the write
          // commits: it tombstones a real instance, and a create that loses its
          // race is terminal, so evicting first would leave the caller with an
          // exception AND an unrelated instance permanently gone — a net loss
          // from an operation that did not happen.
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

          // Defaults declared on the schema (e.g. `.nullable().default(null)`,
          // per BP-023) fill missing fields on both the create and replace
          // branches, so callers only supply the non-nullable scaffold.
          // `stampOrgId` (FIX-1545): the org is decided in the write mutator by
          // `applyStampedOrgId`, against the row the write lands on. The named
          // org is held out of the parse and judged there.
          const stampOrg = nsConfig.stampOrgId === true;
          const { orgId: namedOrg, ...unstamped } = initial ?? {};
          const parsed = parseResourceWriteState(
            nsConfig.stateSchema,
            stampOrg ? unstamped : (initial ?? {}),
            storageKey
          );
          let state = parsed;

          // Capture (cloned) prior state for the updated-hook before
          // persisting. Clone so hook code that caches or mutates `prev`
          // can't observe stale store internals — matches the defensive
          // copy on the per-instance `setState`/`patchState` paths.
          const prevState = exists
            ? (cloneValue(resources[storageKey] as JsonObject) as JsonObject)
            : undefined;

          // `create` writes at "no live row" and is terminal on conflict, so a
          // loser raises already-exists instead of overwriting the winner.
          // `replace` is a deliberate unconditional overwrite — except on a
          // writable: false collection, which stays on create-if-absent.
          // The store, not this context's cache, decides whether a row is
          // live: a missing key (including one this cache still holds after
          // another context deleted it) creates, and a live row is the same
          // read-only refusal as setState.
          const replaceIntent = replace && nsConfig.writable !== false;
          try {
            await options.mutateResourceKey(
              storageKey,
              (current) => {
                // A new instance takes the creating execution's org. A replace of
                // a live one is an update, judged against `current` (this
                // context's view of the row it lands on).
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

          // Whether this was a create or an update is decided by the write, not
          // by the pre-write cache. A non-replace create commits at "no live
          // row", so its success PROVES none existed — even when this context
          // still had the key cached because another context deleted it and the
          // row it recreated is a new generation. Reading `exists` here would
          // route that new generation through the update hooks and hand them the
          // deleted generation's state as `prevState`: a create reported as an
          // update, with a previous state that is no longer anyone's.
          //
          // `replace` on a writable collection is the one case the write cannot
          // answer — it commits at `"any"` precisely to opt out of version
          // checks — so it keeps the cached view. A writable: false replace
          // uses create intent, so success already proved the key was absent.
          const wasUpdate = replaceIntent && exists;

          // Now that the instance really exists, make room for it. Read the
          // resource map fresh — it gained this key — and the just-created key
          // is the most recently accessed, so neither policy selects it.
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
              // The victim was replaced by another context, so the
              // version-checked delete refused. The create itself already
              // committed and is what the caller asked for, so failing here
              // would report a create that demonstrably happened as a failure
              // AND still leave the row behind. Eviction is best-effort
              // capacity management over a cap this design states it does not
              // close — two concurrent creates of different keys can exceed it
              // regardless — so the honest outcome is a successful create over
              // a soft cap, which is the already-documented behaviour. Anything
              // else (rolling the create back, or hunting another victim)
              // destroys a legitimate row or loops to enforce an invariant
              // per-key CAS cannot hold.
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
            // The presence check above is this context's cached view, so a
            // concurrent creator — or a row this context simply never loaded —
            // turns the create into a terminal already-exists. For
            // `getOrCreate` that is the "or get" half of its own contract, not
            // an error: the instance exists, which is all the caller asked for.
            // The provider has already folded the winner's state into the cache
            // off the conflict, so the ref below reads the real instance.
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

          // Validate that key matches pattern. We do this here so the
          // create-branch error (from nsHandle.create) and the patch-branch
          // path produce equivalent diagnostics.
          if (!matchesPattern(nsConfig.pattern, storageKey)) {
            throw new Error(
              `Key "${storageKey}" does not match collection pattern "${nsConfig.pattern}"`
            );
          }

          // Patch branch: merge `update` over existing state, then persist.
          // Persist is the one write parse — an invalid or unstable merge is
          // refused there, in the same words as every other resource write.
          //
          // The merge runs INSIDE the mutator so a CAS retry re-merges
          // `update` over the winner's state rather than re-applying a merge
          // computed against this context's pre-race snapshot.
          const patchExisting = async (): Promise<ResourceRef<JsonObject>> => {
            let committed = false;
            let reported!: JsonObject;
            let postState: JsonObject = {};

            // Enter this key's write chain, like the three per-instance write
            // ops do. Without it, N concurrent `upsert`s of one key inside a
            // single context all start from the same cached version, only one
            // wins per retry round, and a caller can exhaust the retry budget
            // and surface `ConcurrentModificationError` — raised by writers
            // this queue exists precisely to stop from contending. The write
            // is a read-modify-write, so the seed is read INSIDE the chain:
            // reading it outside would hand the mutator a value from before
            // the prior write in the queue committed.
            //
            // Only the persist is inside. Hooks fire after the slot releases,
            // matching every other write op here — a reactive block that
            // patches this same key re-enters `serializeResourceWrite`, and a
            // chain slot taken while we still hold one could never resolve.
            await serializeResourceWrite(storageKey, async () => {
              const seed = (options.readResources()[storageKey] ?? {}) as JsonObject;
              const result = await persistNamespaceInstanceState(
                storageKey,
                nsConfig,
                (current) => updateObjectState(current, update),
                seed
              );
              committed = result.committed;
              // The basis the write landed on, which differs from what this
              // caller read whenever a retry happened. Cloned because hook code
              // may cache or mutate it.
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

          // Create branch: delegate to `create`. Merge `update` over
          // `createOnly` so update wins on overlapping keys (the delta is
          // the "what I'm trying to express now"; createOnly is the
          // scaffold that only matters at first creation).
          const initial = { ...(createOnly ?? {}), ...update };
          try {
            return await nsHandle.create(key, initial);
          } catch (err) {
            // The absence check above is this context's cached view. A
            // concurrent creator makes the create terminal, but `upsert`
            // promised to apply `update` either way — so the loser becomes the
            // patch it would have been had it seen the row. `createOnly` is
            // correctly dropped: the instance was not created by this call.
            // The provider folded the winner's state into the cache off the
            // conflict, so the merge below runs against the real instance.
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

          // Capture the about-to-be-deleted state before the per-key delete so
          // the reactive `deleted` payload can carry it as `prevState`.
          const deletedPrevState = cloneValue(
            (resources[storageKey] ?? {}) as JsonObject
          ) as JsonObject;

          // The durable delete is version-conditional and terminal on conflict,
          // so a delete chosen from this context's snapshot cannot tombstone a
          // generation that replaced it. `deleted` is false when there was no
          // row to remove — the idempotent case the old cached
          // `!(storageKey in resources)` guard was standing in for, now answered
          // by the store rather than by a cache that a concurrent writer can
          // invalidate.
          const deleted = await deleteNamespaceInstance(storageKey);
          if (!deleted) return;
          lruAccess.delete(storageKey);

          if (nsConfig.onInstanceDeleted) {
            await nsConfig.onInstanceDeleted(storageKey, hookCtx(storageKey));
          }

          // A live collection streams deletes too (delta `null`) so the client
          // tombstones the item mid-stream without a refetch; the collection's
          // count / list membership reconcile on the next snapshot. Non-live
          // deletes carry no delta and fall through to the batched-refetch path.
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

      // FIX-688/FIX-700: lazy collections hold only a partial cache and need
      // to load instances on demand before reads. The eager nsHandle already
      // has async reads (FIX-700), so we only need to inject the load-first
      // wrapper for lazy collections — the API contract is the same either way.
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
        // FIX-701: record a lazy read — `cacheHit = !fetched` (true when the
        // ensure short-circuited on an already-loaded key/prefix), with the
        // store round-trip's wall time. The accessor that triggered it is the
        // label; the eager nsHandle delegate below suppresses its own record.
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

    // --- Static resource ---
    // Storage key may differ from the accessor name when this ref is
    // dual-registered under a different alias elsewhere in the flow.
    const storageKey = storageKeys[resourceName] ?? resourceName;

    const readState = (): JsonObject =>
      cloneValue(
        options.readResources()[storageKey] ??
          normalizeResourceDefault(config)
      );

    // Static single resources don't emit resource_change on state mutation by
    // default (only collections do). A `client.live: true` single resource opts
    // into emission so its projected delta merges into the client snapshot
    // mid-stream (FIX-739); non-live singles stay silent on the streaming side.
    //
    // FIX-751: a single with `reactTo` also needs the seam to fire so its
    // reactive block runs, even when it isn't live. So we fire whenever the
    // resource is live OR declares `reactTo`. The live `projection` stays gated
    // on `client.live` (only live resources compute a delta); the `change`
    // delta carries `{ state, prevState }` so the dispatcher can build the
    // payload. `prev` is the pre-mutation state, captured by the caller.
    // Fire AFTER the serialized write releases — never inside the per-key write
    // lock. The payload + projection use the `post` snapshot captured at write
    // time (so they stay consistent under concurrent writes), and dispatching
    // outside the lock lets a reactive `reactTo` block legally patch this same
    // resource: the re-entrant write acquires a fresh chain slot instead of
    // chaining behind — and deadlocking on — the write that is awaiting it.
    const notifySingleChange = async (prev: JsonObject, post: JsonObject): Promise<void> => {
      // Every committed change reaches the seam (FIX-1506): the handler
      // decides what each opt-in gets. The writer's own stream still hears
      // only live singles, `reactTo` still runs only where bound, and a
      // change another session's view may read publishes its notice.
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

    /**
     * The write wrapper for the delta verbs — the single-resource twin of the
     * collection-instance `runDeltaWrite`. Same reason for not applying it to
     * the three existing mutators.
     */
    const runDeltaWrite = async (
      apply: (current: JsonObject) => DeltaOutcome
    ): Promise<void> => {
      const { mutator, refusal, deferWriteError } = createDeltaMutator(apply);
      let prev!: JsonObject;
      let post!: JsonObject;
      let committed = false;
      await serializeResourceWrite(storageKey, async () => {
        const seed = readState();
        ({ committed, previousState: prev } = await persistResourceState(
          storageKey,
          config,
          mutator,
          seed,
          deferWriteError
        ));
        post = readState();
      });
      const refused = refusal();
      if (refused !== undefined) throw refused;
      if (committed) await notifySingleChange(prev, post);
    };

    handles[resourceName] = {
      path: storageKey,
      scope: options.scope,
      uri: `${options.scope}/${storageKey}`,
      config,
      get state() {
        return readState();
      },
      async incState(increments): Promise<void> {
        await runDeltaWrite((current) =>
          applyIncrements(current, storageKey, increments as Record<string, number | undefined>)
        );
      },
      async pushState(field, value): Promise<void> {
        await runDeltaWrite((current) =>
          applyPush(current, storageKey, field, value as JsonValue)
        );
      },
      async patchState(updates: Partial<JsonObject>): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          ({ committed, previousState: prev } = await persistResourceState(
            storageKey,
            config,
            (current) => updateObjectState(current, updates),
            seed
          ));
          post = readState();
        });
        if (committed) await notifySingleChange(prev, post);
      },
      async setState(nextState: JsonObject): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          ({ committed, previousState: prev } = await persistResourceState(
            storageKey,
            config,
            () => nextState,
            seed
          ));
          post = readState();
        });
        if (committed) await notifySingleChange(prev, post);
      },
      async updateState(
        updater: (
          state: JsonObject
        ) => JsonObject | Promise<JsonObject>
      ): Promise<void> {
        let prev!: JsonObject;
        let post!: JsonObject;
        let committed = false;
        await serializeResourceWrite(storageKey, async () => {
          const seed = readState();
          // The driver hands the updater a clone of the state it is writing
          // against — refreshed on every retry — so an in-place mutation can
          // neither alias `prev` nor defeat the driver's no-op comparison, and
          // `prev` comes back as the basis the write actually landed on.
          ({ committed, previousState: prev } = await persistResourceState(
            storageKey,
            config,
            (current) => updater(current),
            seed
          ));
          post = readState();
        });
        if (committed) await notifySingleChange(prev, post);
      },
      getOrPatchState(key: string, compute: () => JsonValue | Promise<JsonValue>): Promise<JsonValue> {
        return singleFlightGetOrPatch(storageKey, readState, handles[resourceName] as ResourceRef<JsonObject>, key, compute);
      },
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
              `Cannot resolve contentTemplateRef "${config.contentTemplateRef}" for resource "${resourceName}" — template resolver not available`
            );
          }
          const rawTemplate = resolver(config.contentTemplateRef);
          if (rawTemplate === null) return null;
          const template = parseResourceTemplate(rawTemplate);
          return renderResourceTemplate(template, readState());
        }
        const raw = contentTextOf(options.readResourceContent()[storageKey]);
        if (raw === undefined) {
          return null;
        }

        if (config.render === undefined) {
          return raw;
        }

        return await config.render(raw, readState());
      },
      async writeContent(content: string): Promise<void> {
        if (config.writable === false) {
          throw readOnlyRefusal(`Resource "${resourceName}" content is read-only`);
        }

        await options.persistResourceContentKey(storageKey, content);
        // A content write carries no state delta. Fire the seam as "updated" (so
        // the FIX-739 client projection refreshes unchanged) with a `contentWrite`
        // marker, which the reactive dispatcher maps to `reactTo.contentUpdated`
        // (FIX-843). Persist runs first, so the reaction reads the fresh body.
        // Mirrors the collection-instance content path (FIX-756 parity).
        await options.onResourceChanged?.(storageKey, "updated", undefined, { contentWrite: true });
      },
      ...fileVerbs(storageKey, resourceName, config)
    };

    // Attach the typed-edge API when the resource declared an `edges` slot.
    // It reads/writes through this ref's own state via `updateState`, so edge
    // writes persist and emit `onResourceChanged` like any other state write.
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
 * How many instances of `pattern` a scope holds: every key that matches,
 * whoever owns it. A collection's cap counts these, on a run's create and on
 * the default write flow's (`default-write-flow.ts`).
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
  // FIX-751: fired after the per-key delete with `evicted: true` so a reactive
  // `deleted` binding can distinguish a capacity eviction from an explicit
  // delete. Omitted by callers that don't wire the seam (mock registries).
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
    // Evict least-recently-used (lowest timestamp in lruAccess)
    evictKey = keys.reduce((oldest, key) => {
      const oldestTime = lruAccess.get(oldest) ?? 0;
      const keyTime = lruAccess.get(key) ?? 0;
      return keyTime < oldestTime ? key : oldest;
    }, keys[0]!);
  } else {
    // "oldest" — evict first key (insertion order)
    evictKey = keys[0]!;
  }

  // Capture the evicted state before the delete so the reactive `deleted`
  // payload can carry it as `prevState`.
  const evictedPrevState = cloneValue(resources[evictKey] as JsonObject) as JsonObject;

  // Per-key delete: removes evictKey and its content from the durable store and
  // the live cache in place, leaving sibling instances untouched. The eviction target is
  // chosen from this context's cache, so the delete is version-conditional and
  // terminal on conflict — an eviction decided from a stale snapshot must not
  // tombstone the generation that replaced it.
  const deleted = await deleteInstance(evictKey);
  if (!deleted) return;
  lruAccess.delete(evictKey);

  if (nsConfig.onInstanceDeleted) {
    await nsConfig.onInstanceDeleted(evictKey, hookCtx(evictKey));
  }

  // A live collection streams evictions too (delta `null`) so the client
  // tombstones the item mid-stream, matching the explicit `delete()` path.
  await onResourceChanged?.(
    evictKey,
    "deleted",
    nsConfig.client?.live === true ? { delta: null } : undefined,
    { state: undefined, prevState: evictedPrevState, evicted: true }
  );
}

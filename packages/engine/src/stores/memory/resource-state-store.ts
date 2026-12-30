// FIX-1323; FIX-1266.
/**
 * In-memory resource state store implementation.
 *
 * Resource state (single-resource and collection-instance alike) is held in
 * nested maps — `scopeType → scopeId → resourceKey` — so a bucket is addressed
 * by **exact** `(scopeType, scopeId)` identity and prefix matching applies only
 * to the resource key inside it. Suitable for development, testing, and
 * single-process deployments where state need not survive process restarts.
 *
 * It is not one flat map keyed `scopeType:scopeId:resourceKey`, scanned by
 * string prefix. Concatenating three caller-supplied strings and re-splitting
 * them by position is ambiguous, and instance-keyed scopes make it reachable:
 * instance ids are part of the `scopeId`, so scope `user:reviewer-a` and
 * scope `user:reviewer-a:b` share a string prefix — one copy's `getAll`,
 * `deleteAll` or `purgeTombstones` would list, tombstone or purge the
 * other's rows. Nesting removes the encoding rather than escaping it.
 *
 * Unlike the in-memory `ContentStore` this is a compare-and-swap store: each
 * row carries a monotonic version and a lifecycle, deletes tombstone rather
 * than remove, and tombstones are retained indefinitely. See
 * {@link ResourceStateStore} for the semantics every adapter shares. JS
 * single-threaded execution gives the compare-and-set its atomicity here —
 * there is no await between the read and the write.
 *
 * Every crossing of the store boundary is deep-copied, in both directions: a
 * write through `toStoredState` (the JSON round-trip, so this adapter commits
 * the same value the serializing adapters do), a read via
 * `cloneValue`. This adapter is the only one that keeps the caller's object graph
 * alive between calls — the other three serialize (filesystem writes JSON, both
 * SQL adapters stringify on write and parse per read), so they get this for
 * free. Without the copies a caller could mutate a stored row through what
 * `get` returned or through the reference it passed to `set`, changing the
 * value while the version stood still. That is precisely the failure this
 * store exists to prevent: the version has to witness the value, or a later
 * CAS write at the old version commits against data that already moved.
 *
 * It keeps index entries (`indexes`) beside its rows, per exact scope: a
 * value's keys, each key's entries, and each index's build marker. A row and
 * its entries change in the same synchronous step, so they commit together.
 */
import { randomUUID } from "node:crypto";
import { cloneValue } from "@flow-state-dev/core/helpers";
import { matchesPattern, type JsonObject } from "@flow-state-dev/core/types";
import type {
  AcrossSessionsQuery,
  AcrossSessionsStoredRow,
  ContentScopeType,
  ExpectedVersion,
  ResourceIndexBuildEntry,
  ResourceIndexBuildStatus,
  ResourceIndexEntry,
  ResourceIndexPage,
  ResourceStateIndexes,
  ResourceStateSetOptions,
  ResourceStateStore,
  SetResult,
  VersionedResourceState
} from "../types";
import { pageOfKeys } from "../list-order";
import {
  assertDeleteExpectedVersion,
  assertSetExpectedVersion,
  checkWriteVersion,
  toStoredState,
  type ResourceStateRow
} from "../resource-state-predicate";
import { listAcrossSessions, missingSessionStore, type AcrossSessionsSessionReads } from "../across-sessions";

/** Options for {@link createInMemoryResourceStateStore}. */
export type InMemoryResourceStateStoreOptions = {
  /** The session store a read across an owner's sessions is joined to. Without it, `listAcrossSessions` refuses. */
  sessions?: AcrossSessionsSessionReads;
};

/** One scope's index entries and build markers. */
type IndexCell = {
  /** `entryToken(collection, index, value)` → the keys with that entry. */
  keysByEntry: Map<string, Set<string>>;
  /** A key → the entry tokens it holds, so a write or delete replaces them. */
  entriesByKey: Map<string, Set<string>>;
  /** `markerToken(collection, index)` → its marker. */
  markers: Map<string, { status: "building" | "built"; build: string; collection: string }>;
};

const entryToken = (collection: string, index: string, value: string): string => JSON.stringify([collection, index, value]);
const markerToken = (collection: string, index: string): string => JSON.stringify([collection, index]);

export class InMemoryResourceStateStore implements ResourceStateStore {
  constructor(private readonly options: InMemoryResourceStateStoreOptions = {}) {}

  /** `scopeType → scopeId → index cell`, beside {@link data}. */
  private readonly indexCells = new Map<ContentScopeType, Map<string, IndexCell>>();

  private indexCell(scopeType: ContentScopeType, scopeId: string, create: true): IndexCell;
  private indexCell(scopeType: ContentScopeType, scopeId: string, create?: false): IndexCell | undefined;
  private indexCell(scopeType: ContentScopeType, scopeId: string, create = false): IndexCell | undefined {
    let byScopeId = this.indexCells.get(scopeType);
    if (byScopeId === undefined) {
      if (!create) return undefined;
      byScopeId = new Map();
      this.indexCells.set(scopeType, byScopeId);
    }
    let cell = byScopeId.get(scopeId);
    if (cell === undefined && create) {
      cell = { keysByEntry: new Map(), entriesByKey: new Map(), markers: new Map() };
      byScopeId.set(scopeId, cell);
    }
    return cell;
  }

  /** Add one entry for `key`; a build and a write both add through here. */
  private addEntry(cell: IndexCell, key: string, token: string): void {
    let keys = cell.keysByEntry.get(token);
    if (keys === undefined) {
      keys = new Set();
      cell.keysByEntry.set(token, keys);
    }
    keys.add(key);
    let tokens = cell.entriesByKey.get(key);
    if (tokens === undefined) {
      tokens = new Set();
      cell.entriesByKey.set(key, tokens);
    }
    tokens.add(token);
  }

  /** Drop every entry `key` holds in this scope. */
  private dropEntries(scopeType: ContentScopeType, scopeId: string, key: string): void {
    const cell = this.indexCell(scopeType, scopeId);
    const tokens = cell?.entriesByKey.get(key);
    if (cell === undefined || tokens === undefined) return;
    for (const token of tokens) {
      const keys = cell.keysByEntry.get(token);
      keys?.delete(key);
      if (keys?.size === 0) cell.keysByEntry.delete(token);
    }
    cell.entriesByKey.delete(key);
  }

  /**
   * After a successful write of `key`: make its entries exactly `entries`, and
   * clear the marker of every covering index the write did not list.
   */
  private keepIndexInStep(scopeType: ContentScopeType, scopeId: string, key: string, entries: ResourceIndexEntry[]): void {
    this.dropEntries(scopeType, scopeId, key);
    const cell = this.indexCell(scopeType, scopeId);
    if (entries.length === 0 && cell === undefined) return;
    const target = cell ?? this.indexCell(scopeType, scopeId, true);
    const listed = new Set<string>();
    for (const entry of entries) {
      listed.add(markerToken(entry.collection, entry.index));
      for (const value of entry.values) this.addEntry(target, key, entryToken(entry.collection, entry.index, value));
    }
    for (const [token, marker] of target.markers) {
      if (listed.has(token) || !matchesPattern(marker.collection, key)) continue;
      target.markers.delete(token);
    }
  }

  readonly indexes: ResourceStateIndexes = {
    state: async (scopeType, scopeId, collection, index): Promise<ResourceIndexBuildStatus> =>
      this.indexCell(scopeType as ContentScopeType, scopeId)?.markers.get(markerToken(collection, index))?.status ?? "unbuilt",

    beginBuild: async (scopeType, scopeId, collection, index): Promise<string> => {
      const build = randomUUID();
      this.indexCell(scopeType as ContentScopeType, scopeId, true).markers.set(markerToken(collection, index), {
        status: "building",
        build,
        collection
      });
      return build;
    },

    completeBuild: async (scopeType, scopeId, collection, index, build, entries: ResourceIndexBuildEntry[]): Promise<boolean> => {
      const cell = this.indexCell(scopeType as ContentScopeType, scopeId);
      const marker = cell?.markers.get(markerToken(collection, index));
      // Fenced on the build's token: a build a write invalidated never completes on a later one's marker.
      if (cell === undefined || marker === undefined || marker.status !== "building" || marker.build !== build) return false;
      marker.status = "built";
      for (const entry of entries) {
        for (const value of entry.values) this.addEntry(cell, entry.key, entryToken(collection, index, value));
      }
      return true;
    },

    findKeys: async (scopeType, scopeId, collection, index, value, page?: ResourceIndexPage): Promise<string[]> => {
      const keys = this.indexCell(scopeType as ContentScopeType, scopeId)?.keysByEntry.get(entryToken(collection, index, value));
      return pageOfKeys(keys ?? [], page);
    }
  };

  /** `scopeType → scopeId → resourceKey → row`. Exact bucket identity. */
  private readonly data = new Map<
    ContentScopeType,
    Map<string, Map<string, ResourceStateRow>>
  >();

  /** The bucket for one exact scope, or `undefined` when nothing is stored there. */
  private bucket(
    scopeType: ContentScopeType,
    scopeId: string
  ): Map<string, ResourceStateRow> | undefined {
    return this.data.get(scopeType)?.get(scopeId);
  }

  // FIX-1323 review.
  /**
   * Drop a bucket that has no rows left, so a process that keeps minting scope
   * ids (a recreated session id purging its tombstones) does
   * not retain one unreachable `Map` per id — retention the flat map it
   * replaced did not have. The `scopeType` parent is deliberately kept: it is a
   * closed three-value union, so it is bounded whatever happens.
   */
  private dropBucketIfEmpty(scopeType: ContentScopeType, scopeId: string): void {
    const byScopeId = this.data.get(scopeType);
    if (byScopeId?.get(scopeId)?.size === 0) byScopeId.delete(scopeId);
  }

  /** The bucket for one exact scope, created empty if it does not exist yet. */
  private ensureBucket(
    scopeType: ContentScopeType,
    scopeId: string
  ): Map<string, ResourceStateRow> {
    let byScopeId = this.data.get(scopeType);
    if (byScopeId === undefined) {
      byScopeId = new Map();
      this.data.set(scopeType, byScopeId);
    }
    let bucket = byScopeId.get(scopeId);
    if (bucket === undefined) {
      bucket = new Map();
      byScopeId.set(scopeId, bucket);
    }
    return bucket;
  }

  async get(
    scopeType: ContentScopeType,
    scopeId: string,
    resourceKey: string
  ): Promise<VersionedResourceState | undefined> {
    const row = this.bucket(scopeType, scopeId)?.get(resourceKey);
    if (row === undefined || row.lifecycle !== "live") return undefined;
    return { state: cloneValue(row.state), version: row.version };
  }

  async set(
    scopeType: ContentScopeType,
    scopeId: string,
    resourceKey: string,
    state: JsonObject,
    expectedVersion: ExpectedVersion,
    options?: ResourceStateSetOptions
  ): Promise<SetResult<JsonObject>> {
    assertSetExpectedVersion(expectedVersion);
    const bucket = this.ensureBucket(scopeType, scopeId);
    const row = bucket.get(resourceKey);
    const check = checkWriteVersion(row, expectedVersion);
    if (check !== undefined) return check;

    // A recreate continues from the tombstone's version, so a version is
    // never reused for a key that has been deleted and written again.
    const nextVersion = (row?.version ?? 0) + 1;
    bucket.set(resourceKey, { state: toStoredState(state), version: nextVersion, lifecycle: "live" });
    this.keepIndexInStep(scopeType, scopeId, resourceKey, options?.indexEntries ?? []);
    return { ok: true, version: nextVersion };
  }

  async delete(
    scopeType: ContentScopeType,
    scopeId: string,
    resourceKey: string,
    expectedVersion: ExpectedVersion
  ): Promise<SetResult<JsonObject>> {
    // Ahead of the idempotent short-circuits below: an unusable
    // `expectedVersion` is refused for every key, live or not.
    assertDeleteExpectedVersion(expectedVersion);
    const bucket = this.bucket(scopeType, scopeId);
    const row = bucket?.get(resourceKey);

    // Nothing live to remove: idempotent success, and no tombstone is minted
    // for a key that never existed (there is no observer to fence). An absent
    // bucket is that same case — no row has ever been written at this scope.
    if (bucket === undefined || row === undefined) return { ok: true, version: 0 };
    if (row.lifecycle !== "live") return { ok: true, version: row.version };

    const check = checkWriteVersion(row, expectedVersion);
    if (check !== undefined) return check;

    // Retain the version, drop the payload — the version is the only thing a
    // tombstone has to carry, and it is retained indefinitely.
    bucket.set(resourceKey, { state: {}, version: row.version, lifecycle: "deleted" });
    this.dropEntries(scopeType, scopeId, resourceKey);
    return { ok: true, version: row.version };
  }

  async getAll(
    scopeType: ContentScopeType,
    scopeId: string
  ): Promise<Record<string, VersionedResourceState>> {
    return this.getByPrefix(scopeType, scopeId, "");
  }

  async getByPrefix(
    scopeType: ContentScopeType,
    scopeId: string,
    keyPrefix: string
  ): Promise<Record<string, VersionedResourceState>> {
    const result: Record<string, VersionedResourceState> = {};
    const bucket = this.bucket(scopeType, scopeId);
    if (bucket === undefined) return result;
    for (const [resourceKey, row] of bucket) {
      if (row.lifecycle !== "live") continue;
      if (resourceKey.startsWith(keyPrefix)) {
        result[resourceKey] = { state: cloneValue(row.state), version: row.version };
      }
    }
    return result;
  }

  async listAcrossSessions(query: AcrossSessionsQuery): Promise<AcrossSessionsStoredRow[]> {
    const sessions = this.options.sessions;
    if (sessions === undefined) throw missingSessionStore("createInMemoryResourceStateStore");
    return listAcrossSessions(
      sessions,
      (sessionKey, keyPrefix) => this.getByPrefix("session", sessionKey, keyPrefix),
      query,
      async (sessionKey, index) =>
        (await this.indexes.state("session", sessionKey, index.collection, index.index)) === "built"
          ? new Set(await this.indexes.findKeys("session", sessionKey, index.collection, index.index, index.value))
          : undefined
    );
  }

  async deleteAll(scopeType: ContentScopeType, scopeId: string): Promise<void> {
    const bucket = this.bucket(scopeType, scopeId);
    if (bucket === undefined) return;
    for (const [resourceKey, row] of bucket) {
      if (row.lifecycle !== "live") continue;
      bucket.set(resourceKey, { state: {}, version: row.version, lifecycle: "deleted" });
    }
    // Every entry of the scope goes: a build may have added one for a key with no live row.
    const cell = this.indexCell(scopeType, scopeId);
    cell?.keysByEntry.clear();
    cell?.entriesByKey.clear();
  }

  async purgeTombstones(scopeType: ContentScopeType, scopeId: string): Promise<void> {
    // Tombstones only — the mirror of `deleteAll`'s `lifecycle !== "live"`
    // skip, and the reason live rows written before the scope record existed
    // survive a re-create. Deleting entries while iterating a `Map` is
    // defined: the iterator visits each remaining key once and never revisits
    // a removed one.
    const bucket = this.bucket(scopeType, scopeId);
    if (bucket === undefined) return;
    for (const [resourceKey, row] of bucket) {
      if (row.lifecycle === "live") continue;
      bucket.delete(resourceKey);
      this.dropEntries(scopeType, scopeId, resourceKey);
    }
    this.dropBucketIfEmpty(scopeType, scopeId);
  }
}

export function createInMemoryResourceStateStore(options: InMemoryResourceStateStoreOptions = {}): ResourceStateStore {
  return new InMemoryResourceStateStore(options);
}

import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyOffsetLimit, assertMaxDepthTwo } from "../shared";
import { sortByUpdatedAtDesc } from "../../utils/sort";
import type { ExpectedVersion, SetResult } from "../types";
import {
  assertDeltaExpectedVersion,
  checkScopeWriteVersion
} from "../scope-write-predicate";

function toFileName(id: string): string {
  return `${encodeURIComponent(id)}.json`;
}

export function toRecordPath(rootDir: string, id: string): string {
  return path.join(rootDir, toFileName(id));
}

export async function ensureDirectory(rootDir: string): Promise<void> {
  await mkdir(rootDir, { recursive: true });
}

/**
 * Crash-safe write of `content` to `target` via a unique temp file plus
 * `rename`. The temp suffix carries `pid + Date.now() + random hex` so
 * concurrent writers (within or across processes) don't collide on the
 * staging path. Used by every filesystem store that needs torn-write
 * resilience.
 */
export async function atomicWrite(
  target: string,
  content: string | Buffer
): Promise<void> {
  const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(16)
    .slice(2)}`;
  await writeFile(tmp, content);
  await rename(tmp, target);
}

export async function readRecord<TValue>(
  rootDir: string,
  id: string
): Promise<TValue | undefined> {
  const filePath = toRecordPath(rootDir, id);

  try {
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as TValue;
  } catch (error) {
    const maybeError = error as NodeJS.ErrnoException;
    if (maybeError.code === "ENOENT") {
      return undefined;
    }

    throw error;
  }
}

export async function writeRecord<TValue>(
  rootDir: string,
  id: string,
  value: TValue
): Promise<void> {
  await ensureDirectory(rootDir);

  const targetPath = toRecordPath(rootDir, id);
  const tempPath = `${targetPath}.tmp-${process.pid}-${Date.now()}-${Math.random()
    .toString(16)
    .slice(2)}`;

  const serialized = JSON.stringify(value, null, 2);
  await writeFile(tempPath, serialized, "utf8");
  await rename(tempPath, targetPath);
}

async function deleteRecord(rootDir: string, id: string): Promise<void> {
  const filePath = toRecordPath(rootDir, id);

  try {
    await rm(filePath);
  } catch (error) {
    const maybeError = error as NodeJS.ErrnoException;
    if (maybeError.code !== "ENOENT") {
      throw error;
    }
  }
}

/**
 * The sidecar file the request store writes alongside the primary record that
 * ends in `.json`: the append-only NDJSON event log (`.events.json`). Per-key
 * runOnce files are named `<id>@<key>.runonce` and abort markers `<id>.abort`,
 * so the listing never reaches them. `listRecords` must skip the event log —
 * it is not a record document, nor even valid standalone JSON.
 *
 * This suffix match is a heuristic: `encodeURIComponent` does not escape `.`,
 * so an arbitrary record id ending in `.events` would collide. It
 * is therefore opt-in (`skipSidecars`) and used only by the request store,
 * whose ids are framework-generated (`req_*`) and never carry those suffixes.
 * Scope stores (session/user/org) live in sidecar-free directories and must
 * not enable it, or a caller-supplied id could be silently dropped.
 */
function isSidecarFile(name: string): boolean {
  return name.endsWith(".events.json");
}

export async function listRecords<TValue>(
  rootDir: string,
  skipSidecars = false
): Promise<TValue[]> {
  await ensureDirectory(rootDir);

  const entries = await readdir(rootDir, { withFileTypes: true });
  const values: TValue[] = [];

  for (const entry of entries) {
    if (
      !entry.isFile() ||
      !entry.name.endsWith(".json") ||
      (skipSidecars && isSidecarFile(entry.name))
    ) {
      continue;
    }

    const filePath = path.join(rootDir, entry.name);
    const raw = await readFile(filePath, "utf8");
    values.push(JSON.parse(raw) as TValue);
  }

  return values;
}

type StoreListOptions = {
  offset?: number;
  limit?: number;
};

type RecordWithIdentity = {
  id: string;
  updatedAt: number;
  version: number;
  state?: Record<string, unknown>;
};

/**
 * Mutator for `casUpdate`: receives the current record and returns the next
 * record body MINUS the `version`/`updatedAt` fields, which `casUpdate`
 * stamps. Keeps the version-bump logic in one place so callers can't drift.
 */
export type CasUpdateMutator<TRecord> = (
  current: TRecord
) => Omit<TRecord, "version" | "updatedAt">;

export type FilesystemRecordStore<
  TRecord extends RecordWithIdentity,
  TListOptions extends StoreListOptions
> = {
  get(id: string): Promise<TRecord | undefined>;
  /**
   * Write a record under the per-id write lock.
   *
   * `beforeWrite` runs inside that lock, immediately before the record file
   * is written, and receives the record as it exists on disk right then. It
   * is the write-side counterpart of `delete`'s `alsoDelete`: it lets a
   * caller inspect or migrate what is already stored without a second,
   * separately-locked round trip. Doing that work ahead of the call instead
   * releases the lock in between, and a delete issued afterwards can run to
   * completion in the gap — leaving this write to recreate the record it
   * just removed.
   *
   * It does not run when a CAS conflict refuses the write, because nothing
   * is written in that case.
   *
   * A hook that returns a record has that record written in place of
   * `value`, which lets a caller carry a field from the stored record
   * through the write under the same lock (the request store's items).
   */
  set(
    id: string,
    value: TRecord,
    expectedVersion: ExpectedVersion,
    beforeWrite?: (current: TRecord | undefined) => Promise<TRecord | void>
  ): Promise<SetResult<TRecord>>;
  /**
   * Atomically read-modify-write a record under the per-id write lock.
   *
   * Use this when the caller needs to merge new fields into the existing
   * record without clobbering concurrent writes. The merge function runs
   * inside the lock against the freshest on-disk state, so a CAS state
   * write that lands while the merge is pending is observed by `current`
   * here and preserved by the merge.
   *
   * The merge may be async, and anything it awaits also runs inside the lock.
   * That is what lets a caller keep a sidecar file (the request store's abort
   * marker) in step with the record it belongs to: without it, the sidecar
   * write lands after the lock is released, where a terminal write or a delete
   * can slip in between the two.
   *
   * Returns the new record, or `undefined` if the record does not exist.
   */
  update(
    id: string,
    merge: (current: TRecord) => TRecord | Promise<TRecord>
  ): Promise<TRecord | undefined>;
  /**
   * Version-predicated read-modify-write under the per-id lock. Unlike
   * `update` (which always writes), `casUpdate` aborts with a conflict when
   * the record is missing or its version doesn't match `expectedVersion`
   * (unless `"any"`). Returns the standard `SetResult`. Backs the delta verbs.
   *
   * `expectedVersion: "absent"` throws — this path updates an existing
   * record. `verb` names the delta verb that called in, so the error points
   * at the real call site rather than at this helper.
   */
  casUpdate<T extends TRecord>(
    id: string,
    expectedVersion: ExpectedVersion,
    mutate: CasUpdateMutator<TRecord>,
    updatedAt: number,
    verb: string
  ): Promise<SetResult<T>>;
  /** Replace a single depth-1 field inside the record's `state` slice (CAS). */
  patchField<T extends TRecord>(
    id: string,
    path: string[],
    value: unknown,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<T>>;
  /** Add `delta` to a depth-1 numeric `state` field; missing/non-numeric → 0 (CAS). */
  incField<T extends TRecord>(
    id: string,
    path: string[],
    delta: number,
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<T>>;
  /** Append to a depth-1 `state` array; missing → []; present non-array → throw. */
  pushToArray<T extends TRecord>(
    id: string,
    path: string[],
    values: unknown[],
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<T>>;
  /** Remove a key from the record's `state` slice (depth-1 or depth-2). */
  deleteField<T extends TRecord>(
    id: string,
    path: string[],
    expectedVersion: ExpectedVersion,
    updatedAt: number
  ): Promise<SetResult<T>>;
  /**
   * Remove a record under the per-id write lock.
   *
   * The lock matters as much here as it does on the write verbs. Deleting
   * outside it lets the removal land *inside* another writer's
   * read-modify-write — between its read and its trailing `writeRecord` — and
   * that write then puts the record straight back, so a delete that reported
   * success leaves the record on disk.
   *
   * `alsoDelete` runs inside the same lock, immediately before the record
   * file is removed. It is the delete-side counterpart of `update`'s async
   * merge: a store with sidecar files (the request store's abort marker, event
   * log and runOnce results) uses it to sweep them in the same serialized
   * step, so no concurrent writer can observe the record and its sidecars
   * disagreeing. The record goes last because it is what makes the id taken:
   * if the sweep throws, the record stays, the id cannot be claimed over the
   * data left behind, and the delete can be retried.
   *
   * `when`, if given, decides under the same lock, from the record read
   * there, whether anything is deleted: when it returns `false` neither
   * `alsoDelete` nor the removal runs. Resolves whether the delete ran.
   */
  delete(
    id: string,
    alsoDelete?: () => Promise<void>,
    when?: (current: TRecord | undefined) => boolean
  ): Promise<boolean>;
  list(options?: TListOptions): Promise<TRecord[]>;
};

export type CreateFilesystemRecordStoreOptions<
  TRecord extends RecordWithIdentity,
  TListOptions extends StoreListOptions
> = {
  rootDir: string;
  filter?: (record: TRecord, options?: TListOptions) => boolean;
  /**
   * Comparator applied before offset/limit. Receives the list options so a
   * store can honor a per-call sort key (e.g. `orderBy`). Defaults to
   * `updatedAt` descending.
   */
  sort?: (left: TRecord, right: TRecord, options?: TListOptions) => number;
  // FIX-1010.
  /**
   * Whether these list options ask for an **unordered** result,
   * in which case `sort` is skipped entirely. Defaults to always ordering.
   */
  unordered?: (options?: TListOptions) => boolean;
  /**
   * Skip `.events.json` sidecar files in `list`. Only the
   * request store (which co-locates sidecars with records and uses
   * framework-generated `req_*` ids) should enable this; see `isSidecarFile`.
   */
  skipSidecars?: boolean;
};

/** Per-id serialization so the read-check-write sequence below is atomic within one process. */
function createWriteLock(): <T>(id: string, fn: () => Promise<T>) => Promise<T> {
  const inflight = new Map<string, Promise<unknown>>();
  return <T>(id: string, fn: () => Promise<T>): Promise<T> => {
    const prior = inflight.get(id) ?? Promise.resolve();
    const next = prior.then(fn, fn);
    // `tracked` exists only to order the queue, so its rejection is nobody's
    // to receive — the caller gets `next`, which carries the real outcome.
    // Without the trailing `catch` a failed operation leaves a rejected
    // promise with no handler attached, which Node reports as an unhandled
    // rejection and, under the default `--unhandled-rejections=throw`, takes
    // the process down. Locked operations do real I/O and can genuinely fail
    // (EIO, ENOSPC, a rejecting `beforeWrite`/merge callback), so a store
    // write that failed cleanly would otherwise kill the host it failed on.
    // Swallowing here also keeps one failure from settling the next waiter,
    // which `prior.then(fn, fn)` already assumes.
    const tracked: Promise<unknown> = next
      .finally(() => {
        if (inflight.get(id) === tracked) {
          inflight.delete(id);
        }
      })
      .catch(() => undefined);
    inflight.set(id, tracked);
    return next;
  };
}

export function createFilesystemRecordStore<
  TRecord extends RecordWithIdentity,
  TListOptions extends StoreListOptions
>(
  options: CreateFilesystemRecordStoreOptions<TRecord, TListOptions>
): FilesystemRecordStore<TRecord, TListOptions> {
  const { rootDir } = options;
  const filter = options.filter;
  const sort = options.sort ?? sortByUpdatedAtDesc;
  const unordered = options.unordered;
  const skipSidecars = options.skipSidecars ?? false;
  const withLock = createWriteLock();

  const record: FilesystemRecordStore<TRecord, TListOptions> = {
    get: async (id: string): Promise<TRecord | undefined> =>
      readRecord<TRecord>(rootDir, id),

    set: (
      id: string,
      value: TRecord,
      expectedVersion: ExpectedVersion,
      beforeWrite?: (current: TRecord | undefined) => Promise<TRecord | void>
    ): Promise<SetResult<TRecord>> =>
      withLock(id, async () => {
        // The read and the decision both sit inside the per-id lock, which
        // is what makes `"absent"` atomic here — but only within this
        // process. Two processes over one directory still race; the
        // limitation is stated on the store contract and unchanged by this.
        const needsCurrent = expectedVersion !== "any" || beforeWrite !== undefined;
        const current = needsCurrent
          ? await readRecord<TRecord>(rootDir, id)
          : undefined;
        if (expectedVersion !== "any") {
          const refused = checkScopeWriteVersion(current, expectedVersion);
          if (refused !== undefined) {
            return {
              ok: false,
              conflict: { currentValue: current, currentVersion: refused.currentVersion }
            };
          }
        }
        // Same lock, same read. A hook that had to re-read or re-lock would
        // reopen the window this parameter exists to close.
        const replaced = beforeWrite === undefined ? undefined : await beforeWrite(current);
        const record = replaced ?? value;
        await writeRecord(rootDir, id, record);
        return { ok: true, version: record.version };
      }),

    update: (
      id: string,
      merge: (current: TRecord) => TRecord | Promise<TRecord>
    ): Promise<TRecord | undefined> =>
      withLock(id, async () => {
        // Re-read inside the lock so concurrent CAS writes (which take the
        // same lock for `set`) are visible. Without this, `update` would race
        // with state-mutation writes and silently overwrite the state field.
        const current = await readRecord<TRecord>(rootDir, id);
        if (current === undefined) return undefined;
        const next = await merge(current);
        await writeRecord(rootDir, id, next);
        return next;
      }),

    casUpdate: <T extends TRecord>(
      id: string,
      expectedVersion: ExpectedVersion,
      mutate: CasUpdateMutator<TRecord>,
      updatedAt: number,
      verb: string
    ): Promise<SetResult<T>> => {
      // Ahead of the lock, and ahead of the `+ 1` below: `"absent"` would
      // otherwise reach that arithmetic and produce the string "absent1" as a
      // version. Throws rather than conflicts — see `assertDeltaExpectedVersion`.
      assertDeltaExpectedVersion(expectedVersion, verb);
      return withLock(id, async () => {
        const current = await readRecord<TRecord>(rootDir, id);
        if (current === undefined) {
          return {
            ok: false,
            conflict: { currentValue: undefined, currentVersion: 0 }
          };
        }
        if (expectedVersion !== "any" && current.version !== expectedVersion) {
          return {
            ok: false,
            conflict: { currentValue: current as T, currentVersion: current.version }
          };
        }
        const newVersion =
          (expectedVersion === "any" ? current.version : expectedVersion) + 1;
        const partialNext = mutate(current);
        const nextRecord = {
          ...partialNext,
          version: newVersion,
          updatedAt
        } as TRecord;
        await writeRecord(rootDir, id, nextRecord);
        return { ok: true, version: newVersion, record: nextRecord as T };
      });
    },

    patchField: <T extends TRecord>(
      id: string,
      path: string[],
      value: unknown,
      expectedVersion: ExpectedVersion,
      updatedAt: number
    ): Promise<SetResult<T>> => {
      assertMaxDepthTwo(path, "patchField");
      return record.casUpdate<T>(
        id,
        expectedVersion,
        (current) => {
          const currentState = current.state ?? {};
          if (path.length === 2) {
            const parentRecord = (currentState[path[0]] as Record<string, unknown>) ?? {};
            return {
              ...current,
              state: { ...currentState, [path[0]]: { ...parentRecord, [path[1]]: value } }
            };
          }
          return {
            ...current,
            state: { ...currentState, [path[0]]: value }
          };
        },
        updatedAt,
        "patchField"
      );
    },

    incField: <T extends TRecord>(
      id: string,
      path: string[],
      delta: number,
      expectedVersion: ExpectedVersion,
      updatedAt: number
    ): Promise<SetResult<T>> => {
      if (path.length !== 1) {
        throw new Error(`incField only supports depth-1 paths; received path of length ${path.length}`);
      }
      return record.casUpdate<T>(
        id,
        expectedVersion,
        (current) => {
          const existing = current.state?.[path[0]];
          if (existing !== undefined && existing !== null && typeof existing !== "number") {
            throw new Error(
              `incField target at path[${path[0]}] is not a number (got ${Array.isArray(existing) ? "array" : typeof existing})`
            );
          }
          const baseline = typeof existing === "number" ? existing : 0;
          return {
            ...current,
            state: { ...(current.state ?? {}), [path[0]]: baseline + delta }
          };
        },
        updatedAt,
        "incField"
      );
    },

    pushToArray: <T extends TRecord>(
      id: string,
      path: string[],
      values: unknown[],
      expectedVersion: ExpectedVersion,
      updatedAt: number
    ): Promise<SetResult<T>> => {
      if (path.length !== 1) {
        throw new Error(`pushToArray only supports depth-1 paths; received path of length ${path.length}`);
      }
      return record.casUpdate<T>(
        id,
        expectedVersion,
        (current) => {
          const existing = current.state?.[path[0]];
          if (existing !== undefined && !Array.isArray(existing)) {
            throw new Error(
              `pushToArray target at path[${path[0]}] is not an array (got ${typeof existing})`
            );
          }
          const baseline = Array.isArray(existing) ? existing : [];
          return {
            ...current,
            state: { ...(current.state ?? {}), [path[0]]: [...baseline, ...values] }
          };
        },
        updatedAt,
        "pushToArray"
      );
    },

    deleteField: <T extends TRecord>(
      id: string,
      path: string[],
      expectedVersion: ExpectedVersion,
      updatedAt: number
    ): Promise<SetResult<T>> => {
      assertMaxDepthTwo(path, "deleteField");
      return record.casUpdate<T>(
        id,
        expectedVersion,
        (current) => {
          const currentState = { ...(current.state ?? {}) };
          if (path.length === 2) {
            const parent = { ...((currentState[path[0]] as Record<string, unknown>) ?? {}) };
            delete parent[path[1]];
            currentState[path[0]] = parent;
          } else {
            delete currentState[path[0]];
          }
          return { ...current, state: currentState };
        },
        updatedAt,
        "deleteField"
      );
    },

    delete: (
      id: string,
      alsoDelete?: () => Promise<void>,
      when?: (current: TRecord | undefined) => boolean
    ): Promise<boolean> =>
      withLock(id, async () => {
        if (when !== undefined && !when(await readRecord<TRecord>(rootDir, id))) {
          return false;
        }
        if (alsoDelete !== undefined) {
          await alsoDelete();
        }
        await deleteRecord(rootDir, id);
        return true;
      }),

    list: async (listOptions?: TListOptions): Promise<TRecord[]> => {
      const all = await listRecords<TRecord>(rootDir, skipSidecars);
      const filtered =
        filter === undefined
          ? all
          : all.filter((entry) => filter(entry, listOptions));

      if (unordered?.(listOptions) !== true) {
        filtered.sort((left, right) => sort(left, right, listOptions));
      }
      return applyOffsetLimit(filtered, listOptions);
    }
  };

  return record;
}

/**
 * A user- or org-shaped store over a filesystem record store: CRUD plus the
 * `patchField` / `incField` / `pushToArray` delta verbs. It does not offer
 * `deleteField`, so a field removal there is written as a full `set`.
 */
export function createFilesystemScopeRecordStore<
  TRecord extends RecordWithIdentity,
  TListOptions extends StoreListOptions
>(options: CreateFilesystemRecordStoreOptions<TRecord, TListOptions>) {
  const store = createFilesystemRecordStore<TRecord, TListOptions>(options);
  return {
    get: store.get,
    set: (id: string, value: TRecord, expectedVersion: ExpectedVersion): Promise<SetResult<TRecord>> =>
      store.set(id, value, expectedVersion),
    patchField: store.patchField<TRecord>,
    incField: store.incField<TRecord>,
    pushToArray: store.pushToArray<TRecord>,
    delete: async (id: string): Promise<void> => {
      await store.delete(id);
    },
    list: store.list
  };
}

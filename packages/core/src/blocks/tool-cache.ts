/**
 * Tool-result memoization — the store.
 *
 * A task board builds one in-memory store per run with
 * `createInMemoryToolCacheStore` and binds it for the run; the substrate
 * wrapping in `compileToolsWithExecute` serves hits from it and writes
 * misses for any tool that declares `cacheable`.
 *
 * The substrate wrapping at `internal/cache-tool-call.ts` imports the
 * types defined here so consumer-facing `ToolCacheStore` and the
 * substrate-internal shape stay unified.
 */

// ---------------------------------------------------------------------------
// Store shape
// ---------------------------------------------------------------------------

/** One cached tool-call entry. */
export interface ToolCacheEntry {
  /** The tool's resolved output. Cached verbatim. */
  output: unknown;
  /** Wall-clock millis (`Date.now()`) when the entry was written. */
  storedAt: number;
  /** Resolved TTL applied to this entry, in ms. `undefined` falls back to the store's default. */
  ttl?: number;
  /** Name of the tool that produced the entry — used for invalidate-by-prefix. */
  toolName: string;
  /**
   * Attribution back to the task whose original call populated this
   * entry, when the call ran inside a Task Board worker. A later
   * cache-hit emit uses this to stamp `sourceTask` on its
   * `tool_output` item.
   */
  sourceTask?: { collectionId: string; taskId: string };
}

/**
 * Store accessor surface. The substrate's `compileToolsWithExecute`
 * (in `generator.ts`) only calls `get` and `set` on the resolved store;
 * `delete` / `invalidate` / `size` are for a host that holds the store.
 */
export interface ToolCacheStore {
  defaultTtl?: number;
  defaultScope?: "run" | "request" | "session";
  get(key: string): ToolCacheEntry | undefined;
  set(key: string, entry: ToolCacheEntry): void;
  delete(key: string): void;
  invalidate(keyOrPrefix: string): number;
  size(): number;
}

// ---------------------------------------------------------------------------
// In-memory LRU
// ---------------------------------------------------------------------------

interface LruEntry {
  key: string;
  value: ToolCacheEntry;
  prev: LruEntry | undefined;
  next: LruEntry | undefined;
}

function createLruStore(opts: {
  defaultTtl?: number;
  defaultScope?: "run" | "request" | "session";
  maxEntries: number;
}): ToolCacheStore {
  const map = new Map<string, LruEntry>();
  let head: LruEntry | undefined; // most-recent
  let tail: LruEntry | undefined; // least-recent

  function detach(entry: LruEntry): void {
    if (entry.prev !== undefined) entry.prev.next = entry.next;
    if (entry.next !== undefined) entry.next.prev = entry.prev;
    if (head === entry) head = entry.next;
    if (tail === entry) tail = entry.prev;
    entry.prev = undefined;
    entry.next = undefined;
  }

  function attachHead(entry: LruEntry): void {
    entry.prev = undefined;
    entry.next = head;
    if (head !== undefined) head.prev = entry;
    head = entry;
    if (tail === undefined) tail = entry;
  }

  function evictIfNeeded(): void {
    while (map.size > opts.maxEntries && tail !== undefined) {
      const t = tail;
      detach(t);
      map.delete(t.key);
    }
  }

  return {
    defaultTtl: opts.defaultTtl,
    defaultScope: opts.defaultScope,
    get(key) {
      const e = map.get(key);
      if (e === undefined) return undefined;
      detach(e);
      attachHead(e);
      return e.value;
    },
    set(key, value) {
      const existing = map.get(key);
      if (existing !== undefined) {
        existing.value = value;
        detach(existing);
        attachHead(existing);
        return;
      }
      const entry: LruEntry = { key, value, prev: undefined, next: undefined };
      map.set(key, entry);
      attachHead(entry);
      evictIfNeeded();
    },
    delete(key) {
      const e = map.get(key);
      if (e === undefined) return;
      detach(e);
      map.delete(key);
    },
    invalidate(keyOrPrefix) {
      let count = 0;
      for (const k of Array.from(map.keys())) {
        if (k === keyOrPrefix || k.startsWith(keyOrPrefix)) {
          const e = map.get(k);
          if (e !== undefined) {
            detach(e);
            map.delete(k);
            count++;
          }
        }
      }
      return count;
    },
    size() {
      return map.size;
    },
  };
}

const DEFAULT_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_ENTRIES = 5000;

/** Create a fresh in-memory LRU store. */
export function createInMemoryToolCacheStore(opts: {
  defaultTtl?: number;
  maxEntries?: number;
  defaultScope?: "run" | "request" | "session";
} = {}): ToolCacheStore {
  return createLruStore({
    defaultTtl: opts.defaultTtl ?? DEFAULT_TTL_MS,
    maxEntries: opts.maxEntries ?? DEFAULT_MAX_ENTRIES,
    defaultScope: opts.defaultScope ?? "run",
  });
}

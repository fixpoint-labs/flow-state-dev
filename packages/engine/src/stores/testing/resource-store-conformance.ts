/**
 * Shared conformance suites for the two keyed resource stores — `ContentStore`
 * (string bodies) and `ResourceStateStore` (`JsonObject` state).
 *
 * The two stores share an addressing scheme — `(scopeType, scopeId,
 * resourceKey)` — but not a concurrency model, so not one suite. `ContentStore` stays last-write-wins and keeps the generic
 * keyed-store core below. `ResourceStateStore` is compare-and-swap, with
 * versioned reads and a delete that tombstones rather than removes, so it gets
 * its own suite covering the CAS, lifecycle and ABA behaviour that the generic
 * core cannot express.
 *
 * Every concrete adapter — memory, filesystem, SQLite, Postgres — runs these
 * via `@flow-state-dev/engine/testing`.
 *
 * These cases run against a single store instance; persistence-across-restart
 * is adapter-specific (close + reopen the backing file) and lives in each
 * adapter's own test file, as does anything asserting on-disk or on-row
 * representation (a tombstone's dropped payload, for instance).
 */
import { describe, expect, it } from "vitest";
import type { JsonObject } from "@flow-state-dev/core/types";
import type {
  ContentStore,
  ExpectedVersion,
  ResourceStateStore,
  ContentScopeType
} from "../types";
import { toStoredState } from "../resource-state-predicate";

/**
 * Keys a prefix read must sort out exactly: neighbours of each prefix in
 * byte order (`docs0` and `docs.` beside `docs/`), LIKE wildcards, multi-byte
 * characters, and the highest code point, whose prefix has no plain
 * successor. Every adapter runs the same corpus against `startsWith`, so the
 * SQL stores' rows match the memory and filesystem stores'.
 */
const PREFIX_CORPUS_KEYS = [
  "docs/one",
  "docs/two/three",
  "docs0",
  "docs.",
  "docr",
  "50%_off",
  "5000_off",
  "café/menu",
  "cafë",
  "z\u{10FFFF}/a",
  "{",
  "😀/a",
  "😁"
];
const PREFIX_CORPUS_PREFIXES = ["", "docs/", "docs", "50%_", "café/", "caf", "z\u{10FFFF}", "😀/"];

/** Scopes beside `session`/`s1` that the prefix corpus is also written to. */
const PREFIX_CORPUS_OTHER_SCOPES: ReadonlyArray<readonly [ContentScopeType, string]> = [
  ["session", "s2"],
  ["user", "s1"]
];

/**
 * Write the prefix corpus to `session`/`s1`, and a renamed copy to each other
 * scope, then assert every corpus prefix reads exactly the `s1` keys that
 * start with it. The copies get their own keys (`<key>-elsewhere`) that match
 * the same prefixes: a read that dropped the scope equality would return
 * them, where a copy under the same key would collapse into the result
 * record unseen. The empty prefix matters most, since its range has no upper
 * bound and only the scope keeps it off the rest of the table.
 */
async function assertPrefixCorpus(
  write: (scopeType: ContentScopeType, scopeId: string, key: string, i: number) => Promise<void>,
  read: (keyPrefix: string) => Promise<Record<string, unknown>>
): Promise<void> {
  for (const [i, key] of PREFIX_CORPUS_KEYS.entries()) {
    await write("session", "s1", key, i);
    for (const [scopeType, scopeId] of PREFIX_CORPUS_OTHER_SCOPES) {
      await write(scopeType, scopeId, `${key}-elsewhere`, i);
    }
  }
  for (const prefix of PREFIX_CORPUS_PREFIXES) {
    const matched = await read(prefix);
    expect({ prefix, keys: Object.keys(matched).sort() }).toEqual({
      prefix,
      keys: PREFIX_CORPUS_KEYS.filter((k) => k.startsWith(prefix)).sort()
    });
  }
}

/** Structural shape of the last-write-wins keyed store (`ContentStore`). */
type KeyedResourceStore<V> = {
  get(scopeType: ContentScopeType, scopeId: string, resourceKey: string): Promise<V | undefined>;
  set(scopeType: ContentScopeType, scopeId: string, resourceKey: string, value: V): Promise<void>;
  delete(scopeType: ContentScopeType, scopeId: string, resourceKey: string): Promise<void>;
  getAll(scopeType: ContentScopeType, scopeId: string): Promise<Record<string, V>>;
  getByPrefix(
    scopeType: ContentScopeType,
    scopeId: string,
    keyPrefix: string
  ): Promise<Record<string, V>>;
  sizes?(scopeType: ContentScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, number>>;
  deleteAll(scopeType: ContentScopeType, scopeId: string): Promise<void>;
};

type ConformanceOptions<V> = {
  /** Display name surfaced in the `describe` block. */
  name: string;
  /** Build a fresh store. Called per-test so cases run against an empty backend. */
  createStore: () => KeyedResourceStore<V> | Promise<KeyedResourceStore<V>>;
  /** Optional teardown hook for adapters with external resources. */
  cleanup?: (store: KeyedResourceStore<V>) => Promise<void> | void;
  /** Produce a distinct, comparable value for index `i`. */
  makeValue: (i: number) => V;
};

/** Register the generic keyed-resource-store conformance cases against a backend. */
function runKeyedResourceStoreConformance<V>(options: ConformanceOptions<V>): void {
  const { name, createStore, cleanup, makeValue } = options;

  describe(`${name} (keyed resource store conformance)`, () => {
    async function withStore(fn: (store: KeyedResourceStore<V>) => Promise<void>): Promise<void> {
      const store = await createStore();
      try {
        await fn(store);
      } finally {
        await cleanup?.(store);
      }
    }

    it("get returns undefined for a missing key", async () => {
      await withStore(async (store) => {
        expect(await store.get("session", "s1", "missing")).toBeUndefined();
      });
    });

    it("set then get round-trips the value", async () => {
      await withStore(async (store) => {
        const value = makeValue(1);
        await store.set("session", "s1", "k1", value);
        expect(await store.get("session", "s1", "k1")).toEqual(value);
      });
    });

    it("set on an existing key is last-write-wins", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "k1", makeValue(1));
        const updated = makeValue(2);
        await store.set("session", "s1", "k1", updated);
        expect(await store.get("session", "s1", "k1")).toEqual(updated);
      });
    });

    it("delete removes a key", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "k1", makeValue(1));
        await store.delete("session", "s1", "k1");
        expect(await store.get("session", "s1", "k1")).toBeUndefined();
      });
    });

    it("getAll returns every key in the scope", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "a", makeValue(1));
        await store.set("session", "s1", "b", makeValue(2));
        const all = await store.getAll("session", "s1");
        expect(Object.keys(all).sort()).toEqual(["a", "b"]);
        expect(all.a).toEqual(makeValue(1));
        expect(all.b).toEqual(makeValue(2));
      });
    });

    it("getByPrefix filters to keys under the prefix", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "docs/one", makeValue(1));
        await store.set("session", "s1", "docs/two", makeValue(2));
        await store.set("session", "s1", "other", makeValue(3));
        const docs = await store.getByPrefix("session", "s1", "docs/");
        expect(Object.keys(docs).sort()).toEqual(["docs/one", "docs/two"]);
      });
    });

    it("getByPrefix with an empty prefix returns every key", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "a", makeValue(1));
        await store.set("session", "s1", "b", makeValue(2));
        const all = await store.getByPrefix("session", "s1", "");
        expect(Object.keys(all).sort()).toEqual(["a", "b"]);
      });
    });

    it("getByPrefix returns exactly the scope's keys that start with the prefix, for any characters", async () => {
      await withStore(async (store) => {
        await assertPrefixCorpus(
          (scopeType, scopeId, key, i) => store.set(scopeType, scopeId, key, makeValue(i)),
          (prefix) => store.getByPrefix("session", "s1", prefix)
        );
      });
    });

    it("sizes, where the store has it, answers exactly the keys getByPrefix does", async () => {
      await withStore(async (store) => {
        if (store.sizes === undefined) return;
        const sizes = store.sizes.bind(store);
        await assertPrefixCorpus(
          (scopeType, scopeId, key, i) => store.set(scopeType, scopeId, key, makeValue(i)),
          (prefix) => sizes("session", "s1", prefix)
        );
      });
    });

    it("getByPrefix treats LIKE wildcards as literal characters", async () => {
      await withStore(async (store) => {
        // `%` and `_` are legal in resource keys and must not act as wildcards.
        await store.set("session", "s1", "50%_off", makeValue(1));
        await store.set("session", "s1", "5000_off", makeValue(2));
        const matched = await store.getByPrefix("session", "s1", "50%_");
        expect(Object.keys(matched)).toEqual(["50%_off"]);
      });
    });

    it("round-trips a dotted-extension nested key through get and getAll", async () => {
      await withStore(async (store) => {
        // A key whose leaf carries its own dot (`utils.ts`) exercises the leaf
        // extension escaping — the stored `.ts` must not be confused with the
        // structural store extension.
        const value = makeValue(7);
        await store.set("session", "s1", "files/src/utils.ts", value);
        expect(await store.get("session", "s1", "files/src/utils.ts")).toEqual(value);
        const all = await store.getAll("session", "s1");
        expect(all["files/src/utils.ts"]).toEqual(value);
      });
    });

    it("isolates keys across scope types and scope ids", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "k", makeValue(1));
        await store.set("session", "s2", "k", makeValue(2));
        await store.set("user", "s1", "k", makeValue(3));
        expect(await store.get("session", "s1", "k")).toEqual(makeValue(1));
        expect(await store.get("session", "s2", "k")).toEqual(makeValue(2));
        expect(await store.get("user", "s1", "k")).toEqual(makeValue(3));
      });
    });

    it("deleteAll clears only the target scope", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "a", makeValue(1));
        await store.set("session", "s2", "a", makeValue(2));
        await store.deleteAll("session", "s1");
        expect(await store.getAll("session", "s1")).toEqual({});
        expect(await store.get("session", "s2", "a")).toEqual(makeValue(2));
      });
    });
  });
}

/** Options for `createContentStoreConformanceTests`. */
export type CreateContentStoreConformanceTestsOptions = {
  /** Display name surfaced in the `describe` block, e.g. `"SQLiteContentStore"`. */
  name: string;
  /** Build a fresh `ContentStore`. Called per-test. */
  createStore: () => ContentStore | Promise<ContentStore>;
  /** Optional teardown hook for adapters with external resources. */
  cleanup?: (store: ContentStore) => Promise<void> | void;
};

/**
 * Register the shared `ContentStore` conformance cases against a backend.
 * Call inside a test file's top-level scope.
 */
export function createContentStoreConformanceTests(
  options: CreateContentStoreConformanceTestsOptions
): void {
  runKeyedResourceStoreConformance<string>({
    ...options,
    makeValue: (i) => `content-${i}`
  });
}

/** Options for `createResourceStateStoreConformanceTests`. */
export type CreateResourceStateStoreConformanceTestsOptions = {
  /** Display name surfaced in the `describe` block, e.g. `"SQLiteResourceStateStore"`. */
  name: string;
  /** Build a fresh `ResourceStateStore`. Called per-test. */
  createStore: () => ResourceStateStore | Promise<ResourceStateStore>;
  /** Optional teardown hook for adapters with external resources. */
  cleanup?: (store: ResourceStateStore) => Promise<void> | void;
  /**
   * Whether the store keeps index entries (`store.indexes`). When `true`, the
   * index-verb cases run against it; when omitted or `false`, the suite
   * asserts the store has no index verbs and only checks that a `set`
   * carrying entries behaves exactly like one without.
   */
  indexes?: boolean;
};

/**
 * Register the shared `ResourceStateStore` conformance cases against a
 * backend. Call inside a test file's top-level scope.
 *
 * Covers the baseline keyed-store behaviour in versioned terms, then the CAS,
 * lifecycle and ABA behaviour that is the whole point of this store being
 * different from `ContentStore`. The contended cases matter most: a
 * value-only design passes every happy-path CAS assertion, so ABA needs a
 * delete between read and write, resurrection needs a delete racing a patch,
 * and the `deleteAll` residual needs a purge racing a create.
 */
export function createResourceStateStoreConformanceTests(
  options: CreateResourceStateStoreConformanceTestsOptions
): void {
  const { name, createStore, cleanup } = options;
  const makeState = (i: number): JsonObject => ({ n: i, label: `state-${i}` });
  if (options.indexes === true) createIndexConformanceTests(options);

  describe(`${name} (resource state store conformance)`, () => {
    async function withStore(fn: (store: ResourceStateStore) => Promise<void>): Promise<void> {
      const store = await createStore();
      try {
        await fn(store);
      } finally {
        await cleanup?.(store);
      }
    }

    /** Seed a key at version 1 and return that version. */
    async function seed(
      store: ResourceStateStore,
      key: string,
      value: JsonObject
    ): Promise<number> {
      const result = await store.set("session", "s1", key, value, 0);
      if (!result.ok) throw new Error(`seed of ${key} conflicted`);
      return result.version;
    }

    // --- baseline keyed behaviour, in versioned terms ---------------------

    it("get returns undefined for a missing key", async () => {
      await withStore(async (store) => {
        expect(await store.get("session", "s1", "missing")).toBeUndefined();
      });
    });

    it("set then get round-trips the state with its version", async () => {
      await withStore(async (store) => {
        const value = makeState(1);
        const written = await store.set("session", "s1", "k1", value, 0);
        expect(written.ok).toBe(true);
        expect(await store.get("session", "s1", "k1")).toEqual({
          state: value,
          version: written.ok ? written.version : -1
        });
      });
    });

    it("getAll returns every live key in the scope with versions", async () => {
      await withStore(async (store) => {
        await seed(store, "a", makeState(1));
        await seed(store, "b", makeState(2));
        const all = await store.getAll("session", "s1");
        expect(Object.keys(all).sort()).toEqual(["a", "b"]);
        expect(all.a).toEqual({ state: makeState(1), version: 1 });
        expect(all.b).toEqual({ state: makeState(2), version: 1 });
      });
    });

    it("getByPrefix filters to live keys under the prefix", async () => {
      await withStore(async (store) => {
        await seed(store, "docs/one", makeState(1));
        await seed(store, "docs/two", makeState(2));
        await seed(store, "other", makeState(3));
        const docs = await store.getByPrefix("session", "s1", "docs/");
        expect(Object.keys(docs).sort()).toEqual(["docs/one", "docs/two"]);
      });
    });

    it("getByPrefix with an empty prefix returns every live key", async () => {
      await withStore(async (store) => {
        await seed(store, "a", makeState(1));
        await seed(store, "b", makeState(2));
        const all = await store.getByPrefix("session", "s1", "");
        expect(Object.keys(all).sort()).toEqual(["a", "b"]);
      });
    });

    it("getByPrefix returns exactly the scope's live keys that start with the prefix, for any characters", async () => {
      await withStore(async (store) => {
        await assertPrefixCorpus(
          async (scopeType, scopeId, key, i) => {
            const result = await store.set(scopeType, scopeId, key, makeState(i), 0);
            if (!result.ok) throw new Error(`seed of ${key} conflicted`);
          },
          (prefix) => store.getByPrefix("session", "s1", prefix)
        );
      });
    });

    it("sizes, where the store has it, answers getByPrefix's live keys and grows with the state", async () => {
      await withStore(async (store) => {
        if (store.sizes === undefined) return;
        const sizes = store.sizes.bind(store);
        await assertPrefixCorpus(
          async (scopeType, scopeId, key, i) => {
            await store.set(scopeType, scopeId, key, makeState(i), "any");
          },
          (prefix) => sizes("session", "s1", prefix)
        );
        await store.set("session", "s3", "short", { text: "é" }, "any");
        await store.set("session", "s3", "long", { text: "é".repeat(5000) }, "any");
        await store.set("session", "s3", "gone", { text: "x" }, "any");
        await store.delete("session", "s3", "gone", "any");
        const found = await sizes("session", "s3", "");
        expect(Object.keys(found).sort()).toEqual(["long", "short"]);
        // Bytes, not characters: `é` is two.
        expect(found.long! - found.short!).toBe(2 * 4999);
      });
    });

    it("getByPrefix treats LIKE wildcards as literal characters", async () => {
      await withStore(async (store) => {
        await seed(store, "50%_off", makeState(1));
        await seed(store, "5000_off", makeState(2));
        const matched = await store.getByPrefix("session", "s1", "50%_");
        expect(Object.keys(matched)).toEqual(["50%_off"]);
      });
    });

    it("round-trips a dotted-extension nested key through get and getAll", async () => {
      await withStore(async (store) => {
        const value = makeState(7);
        await seed(store, "files/src/utils.ts", value);
        expect(await store.get("session", "s1", "files/src/utils.ts")).toEqual({
          state: value,
          version: 1
        });
        const all = await store.getAll("session", "s1");
        expect(all["files/src/utils.ts"]).toEqual({ state: value, version: 1 });
      });
    });

    it("isolates keys across scope types and scope ids", async () => {
      await withStore(async (store) => {
        await store.set("session", "s1", "k", makeState(1), 0);
        await store.set("session", "s2", "k", makeState(2), 0);
        await store.set("user", "s1", "k", makeState(3), 0);
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(1));
        expect((await store.get("session", "s2", "k"))?.state).toEqual(makeState(2));
        expect((await store.get("user", "s1", "k"))?.state).toEqual(makeState(3));
      });
    });

    // --- the stored form: one write, one value, whatever the adapter --------
    //
    // A `stateSchema` can accept values JSON cannot represent — a `z.date()`
    // field, a `Set`, a transform that yields `Infinity`. Three of the four
    // adapters serialize to JSON, so for them the stored value IS the JSON
    // round-trip of what was written. The contract is that every adapter
    // commits that same value: a deployment that tests on memory and runs on
    // SQLite or Postgres reads back what it would have read in test, and a
    // value JSON cannot serialize at all is refused on every adapter rather
    // than kept by one and refused by the rest. One shape, asserted per member
    // so a failure names the value kind, rather than a per-kind rule.

    const flattenedStates: Array<[string, () => Record<string, unknown>]> = [
      ["a Date", () => ({ v: new Date("2026-01-02T03:04:05.000Z") })],
      ["a Map", () => ({ v: new Map([["a", 1]]) })],
      ["a Set", () => ({ v: new Set([1, 2]) })],
      ["a RegExp", () => ({ v: /a+/g })],
      ["Infinity", () => ({ v: Infinity })],
      ["-Infinity", () => ({ v: -Infinity })],
      ["NaN", () => ({ v: NaN })],
      ["-0", () => ({ v: -0 })],
      ["an undefined field", () => ({ v: 1, gone: undefined })],
      ["undefined in an array", () => ({ v: [1, undefined] })],
      ["a sparse array hole", () => ({ v: [1, , 3] })],
      ["a non-index property on an array", () => ({ v: Object.assign([1], { extra: true }) })],
      ["a function field", () => ({ v: 1, fn: () => 1 })],
      ["a function in an array", () => ({ v: [() => 1] })],
      ["a symbol field", () => ({ v: 1, sym: Symbol("s") })]
    ];

    it.each(flattenedStates)(
      "a state holding %s is stored as its JSON round-trip",
      async (_kind, makeValue) => {
        await withStore(async (store) => {
          const written = makeValue();
          const expected = toStoredState(written as JsonObject);
          expect(await store.set("session", "s1", "k", written as JsonObject, 0)).toEqual({
            ok: true,
            version: 1
          });
          expect((await store.get("session", "s1", "k"))?.state).toStrictEqual(expected);
          expect((await store.getAll("session", "s1")).k?.state).toStrictEqual(expected);
        });
      }
    );

    const unserializableStates: Array<[string, () => Record<string, unknown>]> = [
      ["a bigint", () => ({ v: 1n })],
      [
        "a cycle",
        () => {
          const state: Record<string, unknown> = { v: 1 };
          state.self = state;
          return state;
        }
      ]
    ];

    it.each(unserializableStates)(
      "a state holding %s is refused with a TypeError, and nothing is stored",
      async (_kind, makeValue) => {
        await withStore(async (store) => {
          await expect(
            store.set("session", "s1", "k", makeValue() as JsonObject, 0)
          ).rejects.toThrow(TypeError);
          expect(await store.get("session", "s1", "k")).toBeUndefined();
          // No version was spent on the refused write.
          expect(await store.set("session", "s1", "k", makeState(1), 0)).toEqual({
            ok: true,
            version: 1
          });
        });
      }
    );

    // --- snapshot isolation: a read is a copy, not a handle ----------------
    //
    // The contract this store exists for is that the version witnesses the
    // value: holding version N means the bytes you read at N are still the
    // bytes in the store. Any path that hands a caller a live reference into
    // the stored row breaks that — the value moves while the version stands
    // still, so a later CAS write at the old version commits against data that
    // already changed, and the conflict that should have fired never does.
    //
    // Three handles exist, and all three are asserted: what `get`/`getAll`
    // return, what the caller passed to `set` and may still hold, and the
    // `currentValue` a conflict reports. The mutations below are all **nested**
    // on purpose — a shallow copy passes a top-level check while still
    // aliasing the objects underneath, so the depth of the copy is the thing
    // under test, not merely that the identity differs.
    //
    // Adapters that serialize (filesystem writes JSON, both SQL adapters
    // stringify on write and parse per read) satisfy this by construction and
    // cost nothing to assert; the in-memory adapter is the one that has to
    // clone deliberately. Pinning it here rather than in a memory-only test is
    // what stops the next adapter from reintroducing it.

    /** A state with nesting, so a shallow copy cannot pass these cases. */
    const nestedState = (): JsonObject => ({
      profile: { name: "before", flags: { archived: false } },
      tags: ["a"]
    });

    it("a state from get is a snapshot: mutating it does not write through to the store", async () => {
      await withStore(async (store) => {
        await seed(store, "k", nestedState());

        const read = await store.get("session", "s1", "k");
        expect(read).toEqual({ state: nestedState(), version: 1 });

        // Mutate through the returned handle, nested-first.
        const profile = read!.state.profile as JsonObject;
        profile.name = "after";
        (profile.flags as JsonObject).archived = true;
        (read!.state.tags as string[]).push("b");

        // The stored row did not move...
        expect((await store.get("session", "s1", "k"))?.state).toEqual(nestedState());
        // ...through any reader.
        expect((await store.getAll("session", "s1")).k.state).toEqual(nestedState());
        expect((await store.getByPrefix("session", "s1", "k")).k.state).toEqual(nestedState());

        // ...and the version still witnesses it: a real write moves the value
        // to 2, and the version 1 this caller holds is genuinely stale.
        const committed = await store.set("session", "s1", "k", makeState(2), 1);
        expect(committed).toEqual({ ok: true, version: 2 });
        const stale = await store.set("session", "s1", "k", makeState(9), 1);
        expect(stale.ok).toBe(false);
      });
    });

    it("a state from getAll/getByPrefix is a snapshot, not a handle into the store", async () => {
      await withStore(async (store) => {
        await seed(store, "k", nestedState());

        const fromGetAll = (await store.getAll("session", "s1")).k;
        ((fromGetAll.state.profile as JsonObject).flags as JsonObject).archived = true;

        const fromPrefix = (await store.getByPrefix("session", "s1", "k")).k;
        ((fromPrefix.state.profile as JsonObject).flags as JsonObject).archived = true;
        (fromPrefix.state.tags as string[]).push("b");

        expect((await store.get("session", "s1", "k"))?.state).toEqual(nestedState());
        // A stale write must still conflict once a real write moves the row.
        await store.set("session", "s1", "k", makeState(2), 1);
        expect((await store.set("session", "s1", "k", makeState(9), 1)).ok).toBe(false);
      });
    });

    it("the state passed to set is copied, so the caller's retained reference cannot mutate the stored row", async () => {
      await withStore(async (store) => {
        // The other direction of the same aliasing bug: the caller keeps the
        // object it handed to `set`. Codex's finding named only the read side.
        const written = nestedState();
        const first = await store.set("session", "s1", "k", written, 0);
        expect(first).toEqual({ ok: true, version: 1 });

        ((written.profile as JsonObject).flags as JsonObject).archived = true;
        (written.tags as string[]).push("b");

        expect((await store.get("session", "s1", "k"))?.state).toEqual(nestedState());
        expect((await store.get("session", "s1", "k"))?.version).toBe(1);

        const committed = await store.set("session", "s1", "k", makeState(2), 1);
        expect(committed).toEqual({ ok: true, version: 2 });
        expect((await store.set("session", "s1", "k", makeState(9), 1)).ok).toBe(false);
      });
    });

    it("set snapshots before it yields, so a mutation made while the write is in flight is not the one that commits", async () => {
      await withStore(async (store) => {
        // The *timing* half of the same contract, and a different question
        // from the case above: that one asks whether `set` copies at all,
        // this one asks WHEN. An adapter can serialize faithfully and still
        // be wrong if it does so after an `await` — the caller has had
        // control back by then, so whatever it did in the meantime is what
        // gets written. The committed version must witness the value passed
        // to `set`, not the value the caller's object happened to hold once
        // the write got round to looking at it.
        //
        // The mutation below is therefore synchronous, in the window between
        // `set` returning its promise and that promise settling. An adapter
        // that captures in the same tick as the call is unaffected; one that
        // captures behind a lock or a microtask persists the mutation.
        const written = nestedState();
        const pending = store.set("session", "s1", "k", written, 0);
        ((written.profile as JsonObject).flags as JsonObject).archived = true;
        (written.tags as string[]).push("b");

        expect(await pending).toEqual({ ok: true, version: 1 });
        expect((await store.get("session", "s1", "k"))?.state).toEqual(nestedState());

        // And the version genuinely witnesses it: a write at version 1 lands,
        // so the row really is the one this call committed.
        expect(await store.set("session", "s1", "k", makeState(2), 1)).toEqual({
          ok: true,
          version: 2
        });
      });
    });

    it("the currentValue a conflict reports is a snapshot, not a handle into the store", async () => {
      await withStore(async (store) => {
        // Same bug on the error path: a conflict exists to tell a loser what
        // is actually there, and handing it a live handle lets the loser
        // corrupt the winner's row while the winner's version stands still.
        await seed(store, "k", nestedState());
        await store.set("session", "s1", "k", nestedState(), 1); // now version 2

        const stale = await store.set("session", "s1", "k", makeState(9), 1);
        expect(stale.ok).toBe(false);
        if (stale.ok) throw new Error("expected a conflict");
        expect(stale.conflict.currentValue).toEqual(nestedState());

        const reported = stale.conflict.currentValue as JsonObject;
        ((reported.profile as JsonObject).flags as JsonObject).archived = true;
        (reported.tags as string[]).push("b");

        expect((await store.get("session", "s1", "k"))?.state).toEqual(nestedState());
        expect((await store.get("session", "s1", "k"))?.version).toBe(2);
      });
    });

    // --- versioning -------------------------------------------------------

    it("a first create writes version 1", async () => {
      await withStore(async (store) => {
        const result = await store.set("session", "s1", "k", makeState(1), 0);
        expect(result).toEqual({ ok: true, version: 1 });
      });
    });

    it("each committed write bumps the version by exactly 1", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        const second = await store.set("session", "s1", "k", makeState(2), 1);
        expect(second).toEqual({ ok: true, version: 2 });
        const third = await store.set("session", "s1", "k", makeState(3), 2);
        expect(third).toEqual({ ok: true, version: 3 });
        expect(await store.get("session", "s1", "k")).toEqual({
          state: makeState(3),
          version: 3
        });
      });
    });

    it("a stale expectedVersion conflicts and reports the current state and version", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.set("session", "s1", "k", makeState(2), 1); // now at version 2
        const stale = await store.set("session", "s1", "k", makeState(9), 1);
        expect(stale).toEqual({
          ok: false,
          conflict: { currentValue: makeState(2), currentVersion: 2 }
        });
        // and the losing write did not land
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(2));
      });
    });

    it('"any" writes unconditionally and still bumps the version', async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.set("session", "s1", "k", makeState(2), 1); // version 2
        const blind = await store.set("session", "s1", "k", makeState(3), "any");
        expect(blind).toEqual({ ok: true, version: 3 });
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(3));
      });
    });

    it('"any" writes a key that never existed', async () => {
      await withStore(async (store) => {
        const blind = await store.set("session", "s1", "fresh", makeState(1), "any");
        expect(blind).toEqual({ ok: true, version: 1 });
      });
    });

    it('two concurrent "any" writes never commit the same version', async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(0));

        // `"any"` is the opt-out every un-migrated caller passes, so this is
        // the only write path in production until the registry driver lands.
        // If the version bump is computed from a prior read rather than
        // applied atomically, both writers compute the same next version and
        // both commit it — and the loser then holds a version naming the
        // winner's row, so its next version-checked write sails through and
        // clobbers it. That is the lost update this store exists to stop,
        // arriving through the one path that does not check a version.
        const [first, second] = await Promise.all([
          store.set("session", "s1", "k", makeState(1), "any"),
          store.set("session", "s1", "k", makeState(2), "any")
        ]);
        expect(first.ok && second.ok).toBe(true);
        const versions = [first, second].map((r) => (r.ok ? r.version : -1));
        expect(new Set(versions).size).toBe(2);

        // and the row ends at the higher of the two, not at a shared number
        const current = await store.get("session", "s1", "k");
        expect(current?.version).toBe(Math.max(...versions));
      });
    });

    it("expectedVersion 0 inserts when there is no live row", async () => {
      await withStore(async (store) => {
        const created = await store.set("session", "s1", "k", makeState(1), 0);
        expect(created).toEqual({ ok: true, version: 1 });
      });
    });

    it("expectedVersion 0 conflicts against a live row", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        const loser = await store.set("session", "s1", "k", makeState(2), 0);
        expect(loser).toEqual({
          ok: false,
          conflict: { currentValue: makeState(1), currentVersion: 1 }
        });
        // the winner's value stands
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(1));
      });
    });

    it('"absent" inserts when there is no row at all', async () => {
      await withStore(async (store) => {
        const created = await store.set("session", "s1", "k", makeState(1), "absent");
        expect(created).toEqual({ ok: true, version: 1 });
      });
    });

    it('"absent" conflicts against a tombstone, where 0 admits one', async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);

        // The pair is the rule. A tombstone is a row, so the stricter
        // expectation refuses it — and reports no current value, which is what
        // tells a caller "deleted" rather than "retry from what you had".
        const refused = await store.set("session", "s1", "k", makeState(2), "absent");
        expect(refused).toEqual({
          ok: false,
          conflict: { currentValue: undefined, currentVersion: 1 }
        });
        expect(await store.get("session", "s1", "k")).toBeUndefined();

        // ...while `0` — "no live row" — still recreates it, which is what an
        // explicit create after a delete rides on.
        const recreated = await store.set("session", "s1", "k", makeState(2), 0);
        expect(recreated).toEqual({ ok: true, version: 2 });
      });
    });

    // --- tombstones and lifecycle ----------------------------------------

    it("a tombstoned key reads as absent through all three readers", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);
        expect(await store.get("session", "s1", "k")).toBeUndefined();
        expect(await store.getAll("session", "s1")).toEqual({});
        expect(await store.getByPrefix("session", "s1", "")).toEqual({});
      });
    });

    it("delete keeps the version rather than bumping it", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.set("session", "s1", "k", makeState(2), 1); // version 2
        const deleted = await store.delete("session", "s1", "k", 2);
        expect(deleted).toEqual({ ok: true, version: 2 });
      });
    });

    it("deleting an absent key is an idempotent success", async () => {
      await withStore(async (store) => {
        const result = await store.delete("session", "s1", "never", "any");
        expect(result.ok).toBe(true);
      });
    });

    it("deleting an already-tombstoned key is an idempotent success", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);
        const again = await store.delete("session", "s1", "k", "any");
        expect(again.ok).toBe(true);
      });
    });

    it("two concurrent deletes of one live key both report success", async () => {
      await withStore(async (store) => {
        const version = await seed(store, "k", makeState(1));

        // The idempotence rule above is stated sequentially, and an adapter
        // can satisfy the sequential form on a path the raced form never
        // takes — a pre-read that short-circuits on "already tombstoned"
        // answers the second call without ever reaching the write. Race the
        // two and the loser lands on that other path: its write matches
        // nothing, because the winner already tombstoned the row. It must
        // still report success. The requested terminal state was reached, and
        // a caller that treats a conflict as terminal would otherwise abandon
        // a delete that in fact happened.
        const [first, second] = await Promise.all([
          store.delete("session", "s1", "k", version),
          store.delete("session", "s1", "k", version)
        ]);
        expect([first.ok, second.ok]).toEqual([true, true]);

        // Both name the retained version, and the key really is gone.
        for (const result of [first, second]) {
          expect(result.ok && result.version).toBe(version);
        }
        expect(await store.get("session", "s1", "k")).toBeUndefined();
      });
    });

    it("a stale-version delete conflicts instead of tombstoning the current row", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.set("session", "s1", "k", makeState(2), 1); // version 2
        const staleDelete = await store.delete("session", "s1", "k", 1);
        expect(staleDelete).toEqual({
          ok: false,
          conflict: { currentValue: makeState(2), currentVersion: 2 }
        });
        // the row survives, fully readable
        expect(await store.get("session", "s1", "k")).toEqual({
          state: makeState(2),
          version: 2
        });
      });
    });

    it("rejects an expectedVersion that is not a version, rather than treating it as a conflict or a wildcard", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));

        // `ExpectedVersion` is `number | "any" | "absent"`, so every one of
        // these is statically legal at a call site while none of them can
        // name a stored version: `0` means "no live row" and real versions
        // start at `1`. That is a programming error, not a lost race, so it
        // is refused loudly rather than folded into a `SetResult` conflict —
        // a conflict would invite a retry loop that can never converge, and
        // would report a concurrency outcome the store never observed.
        //
        // `-1` is the sharp one: the SQL adapters carry it as the in-band
        // "any" sentinel inside the delete predicate, so before this guard a
        // direct `delete(…, -1)` tombstoned any live row.
        const notVersions: ExpectedVersion[] = [
          -1,
          -5,
          1.5,
          Number.NaN,
          Number.POSITIVE_INFINITY
        ];
        for (const invalid of notVersions) {
          await expect(store.delete("session", "s1", "k", invalid)).rejects.toThrow(
            /expectedVersion/
          );
          await expect(
            store.set("session", "s1", "k", makeState(2), invalid)
          ).rejects.toThrow(/expectedVersion/);
        }

        // `"absent"` splits by verb, and that split is the point. `set`
        // honours it as the stricter of its two create expectations ("no row
        // at all", where `0` is "no live row"). `delete` refuses it: `0`
        // already means "no live row, so the terminal state already holds",
        // and "delete only if absent" asks nothing on top of that. Pinning
        // both halves here holds every adapter to the same split.
        await expect(store.delete("session", "s1", "k", "absent")).rejects.toThrow(
          /expectedVersion/
        );
        const refusedByLiveRow = await store.set(
          "session",
          "s1",
          "k",
          makeState(2),
          "absent"
        );
        expect(refusedByLiveRow).toEqual({
          ok: false,
          conflict: { currentValue: makeState(1), currentVersion: 1 }
        });

        // Nothing was written, and in particular `-1` did not delete the row.
        expect(await store.get("session", "s1", "k")).toEqual({
          state: makeState(1),
          version: 1
        });

        // Also refused on the keys a delete answers without ever consulting
        // the version — absent, and already tombstoned. Those return early on
        // some adapters, so a guard placed behind the version check would
        // leave both paths unreached and this rule unpinned. `"absent"` is
        // checked on the same two paths deliberately: they are precisely
        // where an alias onto `0` would have had to invent a meaning for
        // "delete only if absent".
        for (const invalid of [-1, "absent"] as ExpectedVersion[]) {
          await expect(
            store.delete("session", "s1", "never", invalid)
          ).rejects.toThrow(/expectedVersion/);
        }
        await store.delete("session", "s1", "k", 1);
        for (const invalid of [-1, "absent"] as ExpectedVersion[]) {
          await expect(store.delete("session", "s1", "k", invalid)).rejects.toThrow(
            /expectedVersion/
          );
        }
      });
    });

    it("a refused expectedVersion throws a TypeError with the same message on every adapter and every path", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));

        // The case above pins *that* a non-version is refused. This one pins
        // *how*: the error class and its exact text. A caller may match on
        // either, so both are part of the contract, and every adapter has to
        // produce them identically — including on the delete paths that answer
        // without consulting the version (a key that never existed, a key
        // already tombstoned), where a guard moved behind the early return
        // would stop running without any other case noticing.
        const numericMessage = (received: string): string =>
          `expectedVersion must be a non-negative integer or "any", received ${received}`;
        const deleteAbsentMessage =
          'expectedVersion "absent" is not supported by ResourceStateStore.delete; use 0, which means "no live row" here';

        const notVersions: Array<[ExpectedVersion, string]> = [
          [-1, "-1"],
          [-5, "-5"],
          [1.5, "1.5"],
          [Number.NaN, "NaN"],
          [Number.POSITIVE_INFINITY, "Infinity"],
          [Number.NEGATIVE_INFINITY, "-Infinity"]
        ];

        const refusal = async (write: Promise<unknown>): Promise<unknown> =>
          write.then(
            () => undefined,
            (error: unknown) => error
          );
        const expectRefused = async (write: Promise<unknown>, message: string): Promise<void> => {
          const error = await refusal(write);
          expect(error).toBeInstanceOf(TypeError);
          expect((error as TypeError).message).toBe(message);
        };

        // A live row, then the two early-answer delete paths.
        for (const [invalid, received] of notVersions) {
          await expectRefused(
            store.set("session", "s1", "k", makeState(2), invalid),
            numericMessage(received)
          );
          await expectRefused(store.delete("session", "s1", "k", invalid), numericMessage(received));
          await expectRefused(
            store.delete("session", "s1", "never", invalid),
            numericMessage(received)
          );
        }
        await expectRefused(store.delete("session", "s1", "k", "absent"), deleteAbsentMessage);
        await expectRefused(store.delete("session", "s1", "never", "absent"), deleteAbsentMessage);

        await store.delete("session", "s1", "k", 1);
        for (const [invalid, received] of notVersions) {
          await expectRefused(store.delete("session", "s1", "k", invalid), numericMessage(received));
        }
        await expectRefused(store.delete("session", "s1", "k", "absent"), deleteAbsentMessage);
      });
    });

    it("a conflict against a tombstone reports no current value, so a caller cannot mistake it for a live row", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);
        const patch = await store.set("session", "s1", "k", makeState(2), 1);
        expect(patch).toEqual({
          ok: false,
          conflict: { currentValue: undefined, currentVersion: 1 }
        });
      });
    });

    it("a tombstone never satisfies a positive expectedVersion", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);
        // the tombstone retains version 1 — a writer holding exactly that
        // version must still be refused, or the delete never happened
        const resurrect = await store.set("session", "s1", "k", makeState(5), 1);
        expect(resurrect.ok).toBe(false);
        expect(await store.get("session", "s1", "k")).toBeUndefined();
      });
    });

    // --- ABA, key altitude ------------------------------------------------

    it("a recreate after delete does not reuse a version", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1)); // version 1
        await store.delete("session", "s1", "k", 1); // tombstone retains 1
        const recreated = await store.set("session", "s1", "k", makeState(2), 0);
        expect(recreated).toEqual({ ok: true, version: 2 });
      });
    });

    it("a pre-delete observer's write conflicts against the recreated row (key ABA)", async () => {
      await withStore(async (store) => {
        // an observer reads at version 1
        await seed(store, "k", makeState(1));
        const observed = await store.get("session", "s1", "k");
        expect(observed?.version).toBe(1);

        // the key is deleted and recreated behind its back
        await store.delete("session", "s1", "k", 1);
        await store.set("session", "s1", "k", makeState(2), 0);

        // the stale write must not land on the new generation
        const stale = await store.set("session", "s1", "k", makeState(9), observed!.version);
        expect(stale.ok).toBe(false);
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(2));
      });
    });

    it("retention: a pre-delete version still conflicts long after the delete", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.delete("session", "s1", "k", 1);
        await store.set("session", "s1", "k", makeState(2), 0); // recreated at 2

        // nothing sweeps the tombstone, so the guarantee holds indefinitely.
        // An arbitrary interval must not change the answer.
        await new Promise((resolve) => setTimeout(resolve, 25));

        const stale = await store.set("session", "s1", "k", makeState(9), 1);
        expect(stale.ok).toBe(false);
      });
    });

    // --- deleteAll, scope altitude ---------------------------------------

    it("deleteAll tombstones every live key in the scope and leaves other scopes alone", async () => {
      await withStore(async (store) => {
        await seed(store, "a", makeState(1));
        await store.set("session", "s2", "a", makeState(2), 0);
        await store.deleteAll("session", "s1");
        expect(await store.getAll("session", "s1")).toEqual({});
        expect((await store.get("session", "s2", "a"))?.state).toEqual(makeState(2));
      });
    });

    it("deleteAll racing a write to an existing key: the write conflicts and no row reappears", async () => {
      await withStore(async (store) => {
        // (i) a writer passes its version check, then the purge lands, then
        // the writer commits. It must conflict — not resurrect the key.
        await seed(store, "k", makeState(1));
        const observed = await store.get("session", "s1", "k");
        expect(observed?.version).toBe(1);

        await store.deleteAll("session", "s1");

        const late = await store.set("session", "s1", "k", makeState(2), observed!.version);
        expect(late.ok).toBe(false);
        expect(await store.get("session", "s1", "k")).toBeUndefined();
        expect(await store.getAll("session", "s1")).toEqual({});

        // The conflict above is necessary but NOT sufficient evidence that the
        // purge marked rather than removed: a positive expectedVersion fails
        // against an absent row too, so the assertions so far pass even if
        // `deleteAll` deleted outright and threw the version away. What
        // separates the two is whether the version survived — so recreate and
        // check it continued rather than restarting at 1.
        const recreated = await store.set("session", "s1", "k", makeState(3), 0);
        expect(recreated).toEqual({ ok: true, version: 2 });
      });
    });

    it("deleteAll racing a create of a never-existed key: the create LANDS — the residual this design does not close", async () => {
      await withStore(async (store) => {
        // (ii) `expectedVersion: 0` means "no live row", which a key that
        // never existed satisfies trivially, and a bulk mark only touches
        // rows that already exist. So this create commits into a scope that
        // was already purged. Pinned by a test rather than carried as prose:
        // closing it needs a scope generation, not a per-key predicate.
        await seed(store, "existing", makeState(1));
        await store.deleteAll("session", "s1");

        const created = await store.set("session", "s1", "brand-new", makeState(2), 0);
        expect(created.ok).toBe(true);
        expect((await store.get("session", "s1", "brand-new"))?.state).toEqual(makeState(2));
      });
    });

    it("deleteAll retains each key's version, so a recreate after a purge does not reuse one (scope ABA)", async () => {
      await withStore(async (store) => {
        await seed(store, "k", makeState(1));
        await store.set("session", "s1", "k", makeState(2), 1); // version 2
        await store.deleteAll("session", "s1");

        // the scope is recreated under the same (caller-supplied, reusable) id
        const recreated = await store.set("session", "s1", "k", makeState(3), 0);
        expect(recreated).toEqual({ ok: true, version: 3 });

        // a straggler from the previous generation still cannot land
        const straggler = await store.set("session", "s1", "k", makeState(9), 2);
        expect(straggler.ok).toBe(false);
      });
    });

    // --- purgeTombstones, the scope-re-creation altitude ------------------

    it("purgeTombstones lets a write at \"absent\" land on a deleted key again", async () => {
      await withStore(async (store) => {
        // The whole reason this operation exists. `deleteAll` leaves rows a
        // write at `"absent"` is refused by — correct while the scope is dead,
        // and a permanent brick once its id is reused. This is what a caller
        // re-creating the scope runs to say the new incarnation inherits none
        // of the old one's refusals.
        await seed(store, "k", makeState(1));
        await store.deleteAll("session", "s1");

        const refused = await store.set("session", "s1", "k", makeState(2), "absent");
        expect(refused.ok).toBe(false);

        await store.purgeTombstones("session", "s1");

        const admitted = await store.set("session", "s1", "k", makeState(3), "absent");
        // Version restarts at 1: no row survived to continue from. That IS the
        // trade — pinned so nobody reads the number as a bug.
        expect(admitted).toEqual({ ok: true, version: 1 });
        expect((await store.get("session", "s1", "k"))?.state).toEqual(makeState(3));
      });
    });

    it("purgeTombstones leaves live rows and other scopes untouched", async () => {
      await withStore(async (store) => {
        // Two controls in one, and both are load-bearing. Without the live-row
        // one, an implementation that wiped the scope would pass the case
        // above — and would silently destroy state written under a scope id
        // before its record existed. Without the other-scope one, so would an
        // implementation that ignored the scope predicate entirely.
        await seed(store, "live", makeState(1));
        await store.set("session", "s1", "dead", makeState(2), 0);
        await store.delete("session", "s1", "dead", 1);
        await store.set("session", "s2", "gone", makeState(3), 0);
        await store.delete("session", "s2", "gone", 1);

        await store.purgeTombstones("session", "s1");

        expect((await store.get("session", "s1", "live"))?.state).toEqual(makeState(1));
        // s2's tombstone is untouched, which `get` cannot show — an absent key
        // and a tombstone both read `undefined`. A write at `"absent"` is what
        // separates them, so ask each scope the same question and compare.
        expect((await store.set("session", "s2", "gone", makeState(4), "absent")).ok).toBe(
          false
        );
        expect((await store.set("session", "s1", "dead", makeState(5), "absent")).ok).toBe(
          true
        );
      });
    });

    it("a set carrying index entries keeps every row semantic of one without", async () => {
      await withStore(async (store) => {
        expect(store.indexes === undefined).toBe(options.indexes !== true);
        const entries = { indexEntries: [{ collection: "work/**", index: "byId@1", values: ["a"] }] };
        const created = await store.set("session", "s1", "work/k", makeState(1), 0, entries);
        expect(created).toEqual({ ok: true, version: 1 });
        const conflict = await store.set("session", "s1", "work/k", makeState(2), 0, entries);
        expect(conflict.ok).toBe(false);
        const updated = await store.set("session", "s1", "work/k", makeState(3), 1, entries);
        expect(updated).toEqual({ ok: true, version: 2 });
        expect(await store.get("session", "s1", "work/k")).toEqual({ state: makeState(3), version: 2 });
      });
    });

    it("purgeTombstones on a scope with nothing to reclaim is a no-op, not an error", async () => {
      await withStore(async (store) => {
        // The ordinary case at the call site: every newborn scope purges,
        // because the caller cannot know whether its id was used before. The
        // overwhelmingly common answer is "no".
        await store.purgeTombstones("session", "never-existed");
        expect(await store.getAll("session", "never-existed")).toEqual({});

        await seed(store, "k", makeState(1));
        await store.purgeTombstones("session", "s1");
        expect((await store.get("session", "s1", "k"))?.version).toBe(1);
      });
    });
  });
}

const WORK = "work/**";
const BY_ID = "byId@1";

/** One index entry for `WORK`'s `BY_ID`. */
function byId(...values: string[]) {
  return { indexEntries: [{ collection: WORK, index: BY_ID, values }] };
}

/**
 * The index-verb cases (`store.indexes`), for stores that keep entries.
 *
 * Every case reads entries back through `findKeys` and markers through
 * `state`, never through a table, so an adapter is free in how it stores
 * them. What they pin is the superset rule on `ResourceStateIndexes`: a
 * successful write's entries commit with it, a failed one changes nothing,
 * and a write that does not know an index clears that index's marker.
 */
function createIndexConformanceTests(options: CreateResourceStateStoreConformanceTestsOptions): void {
  const { name, createStore, cleanup } = options;
  const state = (i: number): JsonObject => ({ n: i });

  describe(`${name} (resource state index conformance)`, () => {
    async function withIndexes(
      fn: (store: ResourceStateStore, indexes: NonNullable<ResourceStateStore["indexes"]>) => Promise<void>
    ): Promise<void> {
      const store = await createStore();
      try {
        const indexes = store.indexes;
        if (indexes === undefined) throw new Error(`${name} declares indexes but has no index verbs`);
        await fn(store, indexes);
      } finally {
        await cleanup?.(store);
      }
    }

    /** Mark `BY_ID` of `WORK` built in session s1, with no entries. */
    async function markBuilt(indexes: NonNullable<ResourceStateStore["indexes"]>, collection = WORK): Promise<void> {
      const build = await indexes.beginBuild("session", "s1", collection, BY_ID);
      expect(await indexes.completeBuild("session", "s1", collection, BY_ID, build, [])).toBe(true);
    }

    it("implements all four index verbs", async () => {
      await withIndexes(async (_store, indexes) => {
        for (const verb of ["state", "beginBuild", "completeBuild", "findKeys"] as const) {
          expect(typeof indexes[verb]).toBe("function");
        }
      });
    });

    it("an index nothing has built reads unbuilt and finds nothing", async () => {
      await withIndexes(async (_store, indexes) => {
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("unbuilt");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual([]);
      });
    });

    it("finds a written row by each of its values, keys in ascending order", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/p2/t", state(1), 0, byId("t", "shared"));
        await store.set("session", "s1", "work/p1/t", state(2), 0, byId("t"));
        await store.set("session", "s1", "work/p1/u", state(3), 0, byId("u", "shared"));
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "t")).toEqual(["work/p1/t", "work/p2/t"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "shared")).toEqual(["work/p1/u", "work/p2/t"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "nope")).toEqual([]);
      });
    });

    it("reads one page of keys at a time, after a cursor, in either order", async () => {
      await withIndexes(async (store, indexes) => {
        for (const key of ["work/c", "work/a", "work/e", "work/b", "work/d"]) {
          await store.set("session", "s1", key, state(1), 0, byId("open"));
        }
        await store.set("session", "s1", "work/z", state(1), 0, byId("done"));
        const page = (order: "asc" | "desc", after?: string) =>
          indexes.findKeys("session", "s1", WORK, BY_ID, "open", { limit: 2, order, ...(after !== undefined ? { after } : {}) });
        expect(await page("asc")).toEqual(["work/a", "work/b"]);
        expect(await page("asc", "work/b")).toEqual(["work/c", "work/d"]);
        expect(await page("asc", "work/d")).toEqual(["work/e"]);
        expect(await page("desc")).toEqual(["work/e", "work/d"]);
        expect(await page("desc", "work/d")).toEqual(["work/c", "work/b"]);
        expect(await page("desc", "work/b")).toEqual(["work/a"]);
        expect(await page("desc", "work/a")).toEqual([]);
      });
    });

    it("finds a row by a long, poorly compressible value, written by a set and by a build", async () => {
      await withIndexes(async (store, indexes) => {
        // Random hex well past a B-tree entry's ~2.7 KB limit: a store that
        // keys entries on the raw value refuses the write.
        const long = (seed: number) => {
          let x = seed;
          return Array.from({ length: 6000 }, () => {
            x = (Math.imul(x, 1103515245) + 12345) >>> 0;
            return (x >>> 28).toString(16);
          }).join("");
        };
        const [written, built] = [long(1), long(2)];
        await store.set("session", "s1", "work/w", state(1), 0, byId(written));
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, written)).toEqual(["work/w"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, `${written.slice(0, -1)}x`)).toEqual([]);

        const build = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        expect(await indexes.completeBuild("session", "s1", WORK, BY_ID, build, [{ key: "work/b", values: [built] }])).toBe(true);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, built)).toEqual(["work/b"]);
      });
    });

    it("keeps one scope's entries out of every other scope", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/a", state(1), 0, byId("a"));
        await store.set("session", "s2", "work/b", state(2), 0, byId("a"));
        await store.set("user", "s1", "work/c", state(3), 0, byId("a"));
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/a"]);
        expect(await indexes.findKeys("session", "s2", WORK, BY_ID, "a")).toEqual(["work/b"]);
        expect(await indexes.findKeys("user", "s1", WORK, BY_ID, "a")).toEqual(["work/c"]);
      });
    });

    it("keys entries by the full collection pattern and the stored index name", async () => {
      await withIndexes(async (store, indexes) => {
        // Both patterns have the storage prefix `data`; neither may answer for the other.
        const notes = "data/[topic]/notes";
        const observations = "data/[topic]/observations";
        await store.set("session", "s1", "data/x/notes", state(1), 0, {
          indexEntries: [
            { collection: notes, index: BY_ID, values: ["a"] },
            { collection: notes, index: "byId@2", values: ["b"] }
          ]
        });
        expect(await indexes.findKeys("session", "s1", notes, BY_ID, "a")).toEqual(["data/x/notes"]);
        expect(await indexes.findKeys("session", "s1", notes, "byId@2", "b")).toEqual(["data/x/notes"]);
        expect(await indexes.findKeys("session", "s1", notes, "byId@2", "a")).toEqual([]);
        expect(await indexes.findKeys("session", "s1", observations, BY_ID, "a")).toEqual([]);
      });
    });

    it("a successful set makes the key's entries exactly the ones it lists", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("old", "kept"));
        await store.set("session", "s1", "work/k", state(2), 1, byId("new", "kept"));
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "old")).toEqual([]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "new")).toEqual(["work/k"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "kept")).toEqual(["work/k"]);

        // A set that lists nothing leaves the key with no entries.
        await store.set("session", "s1", "work/k", state(3), "any");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "new")).toEqual([]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "kept")).toEqual([]);
      });
    });

    it("writes entries on every create path: create-if-absent, absent, any, and a recreate", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/zero", state(1), 0, byId("zero"));
        await store.set("session", "s1", "work/absent", state(1), "absent", byId("absent"));
        await store.set("session", "s1", "work/any", state(1), "any", byId("any"));
        await store.set("session", "s1", "work/re", state(1), 0, byId("first"));
        await store.delete("session", "s1", "work/re", 1);
        await store.set("session", "s1", "work/re", state(2), 0, byId("again"));
        for (const value of ["zero", "absent", "any"]) {
          expect(await indexes.findKeys("session", "s1", WORK, BY_ID, value)).toEqual([`work/${value}`]);
        }
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "first")).toEqual([]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "again")).toEqual(["work/re"]);
      });
    });

    it("a set that conflicts changes no entry", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("before"));
        const stale = await store.set("session", "s1", "work/k", state(2), 7, byId("after"));
        const lostCreate = await store.set("session", "s1", "work/k", state(2), 0, byId("after"));
        const lostAbsent = await store.set("session", "s1", "work/k", state(2), "absent", byId("after"));
        expect([stale.ok, lostCreate.ok, lostAbsent.ok]).toEqual([false, false, false]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "before")).toEqual(["work/k"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "after")).toEqual([]);
      });
    });

    it("delete removes the key's entries, and a delete that conflicts keeps them", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("a"));
        await store.set("session", "s1", "work/j", state(1), 0, byId("a"));
        expect((await store.delete("session", "s1", "work/k", 9)).ok).toBe(false);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/j", "work/k"]);
        await store.delete("session", "s1", "work/k", 1);
        await store.delete("session", "s1", "work/j", "any");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual([]);
      });
    });

    it("deleteAll removes the scope's entries and no other scope's", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("a"));
        await store.set("session", "s2", "work/k", state(1), 0, byId("a"));
        await store.deleteAll("session", "s1");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual([]);
        expect(await indexes.findKeys("session", "s2", WORK, BY_ID, "a")).toEqual(["work/k"]);
      });
    });

    it("purgeTombstones removes entries a build added for a key deleted since its scan", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/live", state(1), 0, byId("a"));
        await store.set("session", "s1", "work/gone", state(1), 0);
        const build = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        // The build read `work/gone` before this delete landed.
        await store.delete("session", "s1", "work/gone", 1);
        await indexes.completeBuild("session", "s1", WORK, BY_ID, build, [{ key: "work/gone", values: ["a"] }]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/gone", "work/live"]);
        await store.purgeTombstones("session", "s1");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/live"]);
      });
    });

    it("a build moves the index from unbuilt to building to built and adds its entries", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/legacy", state(1), 0);
        const build = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("building");
        const built = await indexes.completeBuild("session", "s1", WORK, BY_ID, build, [
          { key: "work/legacy", values: ["a", "b"] }
        ]);
        expect(built).toBe(true);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/legacy"]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "b")).toEqual(["work/legacy"]);
        expect(await indexes.state("session", "s2", WORK, BY_ID)).toBe("unbuilt");
      });
    });

    it("a build only adds: an entry a live write made during the scan survives it", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0);
        const build = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        // The build scanned `work/k` at value "old"; this write lands before it completes.
        await store.set("session", "s1", "work/k", state(2), 1, byId("new"));
        await indexes.completeBuild("session", "s1", WORK, BY_ID, build, [{ key: "work/k", values: ["old"] }]);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "new")).toEqual(["work/k"]);
        // The stale entry is allowed: the engine re-checks every hit against its row.
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "old")).toEqual(["work/k"]);
      });
    });

    it("completeBuild with no building marker writes nothing and reports false", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0);
        expect(
          await indexes.completeBuild("session", "s1", WORK, BY_ID, "no-such-build", [{ key: "work/k", values: ["a"] }])
        ).toBe(false);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("unbuilt");
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual([]);
      });
    });

    it("a write that does not list a covering index clears its marker; one that lists it keeps it", async () => {
      await withIndexes(async (store, indexes) => {
        await markBuilt(indexes);
        await store.set("session", "s1", "work/a", state(1), 0, byId("a"));
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");

        // Listed with no values still counts as knowing the index.
        await store.set("session", "s1", "work/b", state(1), 0, byId());
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");

        await store.set("session", "s1", "work/c", state(1), 0);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("unbuilt");
      });
    });

    it("a write during a build clears the building marker, so the build does not mark itself built", async () => {
      await withIndexes(async (store, indexes) => {
        const build = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        // Its scan missed this row, and this writer knows no index.
        await store.set("session", "s1", "work/late", state(1), 0);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("unbuilt");
        expect(await indexes.completeBuild("session", "s1", WORK, BY_ID, build, [])).toBe(false);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("unbuilt");
      });
    });

    it("a build a write invalidated cannot complete on a later build's marker", async () => {
      await withIndexes(async (store, indexes) => {
        const first = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        // The first build scanned an empty collection; this write clears its marker.
        await store.set("session", "s1", "work/late", state(1), 0);
        const second = await indexes.beginBuild("session", "s1", WORK, BY_ID);
        expect(await indexes.completeBuild("session", "s1", WORK, BY_ID, first, [])).toBe(false);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("building");
        expect(
          await indexes.completeBuild("session", "s1", WORK, BY_ID, second, [{ key: "work/late", values: ["a"] }])
        ).toBe(true);
        expect(await indexes.findKeys("session", "s1", WORK, BY_ID, "a")).toEqual(["work/late"]);
      });
    });

    it("clears only the markers whose pattern covers the written key, in the written scope", async () => {
      await withIndexes(async (store, indexes) => {
        const single = "flat/*";
        const notes = "data/[topic]/notes";
        for (const collection of [WORK, single, notes]) await markBuilt(indexes, collection);

        await store.set("session", "s1", "other/k", state(1), 0);
        await store.set("session", "s1", "flat/a/deep", state(1), 0);
        await store.set("session", "s1", "data/x/observations", state(1), 0);
        await store.set("session", "s2", "work/k", state(1), 0);
        await store.set("user", "s1", "work/k", state(1), 0);
        for (const collection of [WORK, single, notes]) {
          expect(await indexes.state("session", "s1", collection, BY_ID)).toBe("built");
        }

        await store.set("session", "s1", "flat/a", state(1), 0);
        await store.set("session", "s1", "data/x/notes", state(1), 0);
        expect(await indexes.state("session", "s1", single, BY_ID)).toBe("unbuilt");
        expect(await indexes.state("session", "s1", notes, BY_ID)).toBe("unbuilt");
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");
      });
    });

    it("a set that conflicts clears no marker", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("a"));
        await markBuilt(indexes);
        expect((await store.set("session", "s1", "work/k", state(2), 5)).ok).toBe(false);
        expect((await store.set("session", "s1", "work/k", state(2), 0)).ok).toBe(false);
        expect((await store.set("session", "s1", "work/k", state(2), "absent")).ok).toBe(false);
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");
      });
    });

    it("delete and deleteAll leave the markers alone", async () => {
      await withIndexes(async (store, indexes) => {
        await store.set("session", "s1", "work/k", state(1), 0, byId("a"));
        await markBuilt(indexes);
        await store.delete("session", "s1", "work/k", 1);
        await store.deleteAll("session", "s1");
        await store.purgeTombstones("session", "s1");
        expect(await indexes.state("session", "s1", WORK, BY_ID)).toBe("built");
      });
    });
  });
}

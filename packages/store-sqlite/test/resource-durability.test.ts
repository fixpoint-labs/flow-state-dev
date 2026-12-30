/**
 * FIX-687 regression coverage for the SQLite resource stores.
 *
 * Two concerns:
 *  - Conformance: the SQLite-backed `ContentStore` and `ResourceStateStore`
 *    satisfy the shared keyed-resource-store contract (run against `:memory:`).
 *  - Durability: content and state survive a process restart. The original bug
 *    was that both stores were backed by an in-memory `Map`, so a "persistent"
 *    SQLite registry silently dropped them on restart. This is reproduced by
 *    writing through a file-backed registry, closing it, reopening the same
 *    file, and asserting the values are still readable. Before the fix this
 *    test fails (the reopened registry sees nothing); after it, it passes.
 */
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import {
  createContentStoreConformanceTests,
  createResourceStateStoreConformanceTests
} from "@flow-state-dev/engine/testing";
import { createSQLiteStores } from "../src/host";
import { createSQLiteContentStore } from "../src/content-store";
import { createSQLiteResourceStateStore } from "../src/resource-state-store";
import { initializeSchema } from "../src/schema";

function freshDb(): Database.Database {
  const db = new Database(":memory:");
  initializeSchema(db);
  return db;
}

createContentStoreConformanceTests({
  name: "SQLiteContentStore",
  createStore: () => {
    const db = freshDb();
    const store = createSQLiteContentStore(db);
    (store as unknown as { __db: Database.Database }).__db = db;
    return store;
  },
  cleanup: (store) => {
    (store as unknown as { __db: Database.Database }).__db.close();
  }
});

createResourceStateStoreConformanceTests({
  name: "SQLiteResourceStateStore",
  indexes: true,
  createStore: () => {
    const db = freshDb();
    const store = createSQLiteResourceStateStore(db);
    (store as unknown as { __db: Database.Database }).__db = db;
    return store;
  },
  cleanup: (store) => {
    (store as unknown as { __db: Database.Database }).__db.close();
  }
});

describe("SQLite resource durability across restart", () => {
  let tmpFile: string;

  beforeEach(() => {
    tmpFile = path.join(
      os.tmpdir(),
      `fsd-resource-durability-${Date.now()}-${Math.random().toString(36).slice(2)}.sqlite`
    );
  });

  afterEach(() => {
    for (const suffix of ["", "-wal", "-shm"]) {
      try {
        fs.unlinkSync(tmpFile + suffix);
      } catch {
        // ignore — file may not exist
      }
    }
  });

  it("resource content survives close and reopen", async () => {
    const first = createSQLiteStores({ filename: tmpFile });
    await first.content.set("session", "sess_1", "artifacts/doc", "hello world");
    await first.content.set("user", "user_1", "profile", "bio text");
    first.close();

    const second = createSQLiteStores({ filename: tmpFile, skipSchemaInit: true });
    expect(await second.content.get("session", "sess_1", "artifacts/doc")).toBe("hello world");
    expect(await second.content.get("user", "user_1", "profile")).toBe("bio text");
    second.close();
  });

  it("resource state survives close and reopen", async () => {
    const first = createSQLiteStores({ filename: tmpFile });
    await first.resourceState.set("session", "sess_1", "counter", { count: 42 }, 0);
    await first.resourceState.set(
      "session",
      "sess_1",
      "items/a",
      { label: "a", nested: { ok: true } },
      0
    );
    first.close();

    const second = createSQLiteStores({ filename: tmpFile, skipSchemaInit: true });
    expect(await second.resourceState.get("session", "sess_1", "counter")).toEqual({
      state: { count: 42 },
      version: 1
    });
    expect(await second.resourceState.get("session", "sess_1", "items/a")).toEqual({
      state: { label: "a", nested: { ok: true } },
      version: 1
    });
    second.close();
  });
});

/**
 * Retention behaviour specific to the SQL adapter: the retained tombstone
 * survives a real close/reopen — which is the only place "retention is the
 * guarantee" can actually be observed durably.
 */
describe("SQLite resource_state tombstone retention", () => {
  let tmpFile: string;
  beforeEach(() => {
    tmpFile = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), "fsd-sqlite-tombstone-")),
      "store.db"
    );
  });
  afterEach(() => {
    fs.rmSync(path.dirname(tmpFile), { recursive: true, force: true });
  });

  it("retains a tombstone across a close and reopen, so a pre-delete version still conflicts", async () => {
    const first = createSQLiteStores({ filename: tmpFile });
    await first.resourceState.set("session", "s1", "k", { v: 1 }, 0); // version 1
    await first.resourceState.delete("session", "s1", "k", 1);
    first.close();

    const second = createSQLiteStores({ filename: tmpFile, skipSchemaInit: true });
    // The tombstone reads as absent…
    expect(await second.resourceState.get("session", "s1", "k")).toBeUndefined();
    // …but its version survived the restart, so a recreate does not reuse it
    const recreated = await second.resourceState.set("session", "s1", "k", { v: 2 }, 0);
    expect(recreated).toEqual({ ok: true, version: 2 });
    // …and a straggler holding the pre-delete version still conflicts.
    const straggler = await second.resourceState.set("session", "s1", "k", { v: 9 }, 1);
    expect(straggler.ok).toBe(false);
    second.close();
  });

  it("stores a tombstone as an empty object rather than the last value", async () => {
    const stores = createSQLiteStores({ filename: tmpFile });
    await stores.resourceState.set("session", "s1", "k", { secret: "value" }, 0);
    await stores.resourceState.delete("session", "s1", "k", 1);
    stores.close();

    const check = new Database(tmpFile);
    const row = check
      .prepare(
        "SELECT state, version, lifecycle FROM resource_state WHERE resource_key = 'k'"
      )
      .get() as { state: string; version: number; lifecycle: string };
    expect(row.lifecycle).toBe("deleted");
    expect(row.version).toBe(1); // retained
    expect(JSON.parse(row.state)).toEqual({}); // payload dropped
    check.close();
  });
});

/**
 * Index entries commit with their row or not at all. The shared conformance
 * suite cannot make the entry write fail; here it fails for real, because its
 * table is gone, and the row must not be there afterwards.
 */
describe("SQLite resource state: a row and its index entries commit together", () => {
  const entries = { indexEntries: [{ collection: "work/**", index: "byId@1", values: ["a"] }] };

  it("leaves no row behind when its entries cannot be written", async () => {
    const db = freshDb();
    const store = createSQLiteResourceStateStore(db);
    db.exec("DROP TABLE resource_index");
    await expect(store.set("session", "s1", "work/k", { n: 1 }, 0, entries)).rejects.toThrow();
    await expect(store.set("session", "s1", "work/j", { n: 1 }, "any", entries)).rejects.toThrow();
    expect(await store.getAll("session", "s1")).toEqual({});
    db.close();
  });

  it("keeps the row live when its tombstone's entries cannot be removed", async () => {
    const db = freshDb();
    const store = createSQLiteResourceStateStore(db);
    await store.set("session", "s1", "work/k", { n: 1 }, 0, entries);
    db.exec("DROP TABLE resource_index");
    await expect(store.delete("session", "s1", "work/k", 1)).rejects.toThrow();
    expect(await store.get("session", "s1", "work/k")).toEqual({ state: { n: 1 }, version: 1 });
    db.close();
  });
});

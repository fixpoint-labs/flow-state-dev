/**
 * Unit tests for the in-memory tool cache store and the
 * `canonicalizeToolArgs` helper.
 */
import { describe, expect, it } from "vitest";
import { canonicalizeToolArgs, type ToolCacheEntry } from "../src/index";
import { createInMemoryToolCacheStore } from "../src/internal/index";

function makeEntry(toolName: string, output: unknown): ToolCacheEntry {
  return { output, storedAt: Date.now(), toolName };
}

describe("createInMemoryToolCacheStore", () => {
  it("get returns undefined for missing keys", () => {
    const store = createInMemoryToolCacheStore();
    expect(store.get("missing")).toBeUndefined();
  });

  it("set then get returns the stored value", () => {
    const store = createInMemoryToolCacheStore();
    const entry = makeEntry("t", { a: 1 });
    store.set("k", entry);
    expect(store.get("k")).toBe(entry);
  });

  it("evicts the least-recently used entry once 5000 entries are exceeded", () => {
    const store = createInMemoryToolCacheStore();
    for (let i = 0; i < 5000; i++) store.set(`k${i}`, makeEntry("t", i));
    // Reading `k0` makes it the most recent, so `k1` is the oldest.
    expect(store.get("k0")).toBeDefined();
    store.set("k5000", makeEntry("t", 5000));
    expect(store.get("k1")).toBeUndefined();
    expect(store.get("k0")).toBeDefined();
    expect(store.get("k2")).toBeDefined();
    expect(store.get("k5000")).toBeDefined();
  });
});

describe("canonicalizeToolArgs", () => {
  it("two objects with different key order produce the same canonical string", () => {
    const a = canonicalizeToolArgs({ x: 1, y: 2, z: { b: 3, a: 4 } });
    const b = canonicalizeToolArgs({ z: { a: 4, b: 3 }, y: 2, x: 1 });
    expect(a).toBe(b);
  });

  it("Date values get ISO-stringified", () => {
    const d = new Date("2026-01-02T03:04:05.000Z");
    const out = canonicalizeToolArgs({ when: d });
    expect(out).toContain("2026-01-02T03:04:05.000Z");
  });

  it("throws naming the type for function values", () => {
    expect(() => canonicalizeToolArgs({ f: () => 1 })).toThrow(/function/);
  });

  it("throws naming the type for symbol values", () => {
    expect(() => canonicalizeToolArgs({ s: Symbol("x") })).toThrow(/symbol/);
  });
});

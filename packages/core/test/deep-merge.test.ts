// FIX-3176 (Codex P1 on #6331): a merge of parsed JSON must not let a `__proto__` key plant
// an inherited value that a schema then reads as set.
import { describe, expect, it } from "vitest";
import { deepMerge } from "../src/helpers/deep-merge";

describe("deepMerge", () => {
  it("skips __proto__, constructor and prototype in the override, at any depth", () => {
    const override = JSON.parse(
      '{"__proto__":{"setup":"evil"},"constructor":{"x":1},"nested":{"__proto__":{"setup":"evil"},"ok":true}}',
    ) as Record<string, unknown>;
    const merged = deepMerge({ nested: { kept: 1 } }, override) as Record<string, any>;
    expect(merged.setup).toBeUndefined();
    expect(Object.getPrototypeOf(merged)).toBe(Object.prototype);
    expect(merged.nested.setup).toBeUndefined();
    expect(merged.nested).toEqual({ kept: 1, ok: true });
    expect(Object.prototype.hasOwnProperty.call(merged, "constructor")).toBe(false);
  });

  it("still merges ordinary keys, override winning", () => {
    expect(deepMerge({ a: 1, b: { c: 1 } }, { b: { d: 2 } })).toEqual({ a: 1, b: { c: 1, d: 2 } });
  });
});

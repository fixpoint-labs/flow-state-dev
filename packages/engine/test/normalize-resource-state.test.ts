/**
 * Unit tests for the single canonical resource-state normalizer. `route-utils`
 * and `context/resource-registry` each held a copy of this ladder before it was
 * extracted, so these pin the rung order — declared `default`, then
 * `safeParse(undefined)`, then `safeParse({})`, then `{}` — that both call
 * paths now depend on.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ResourceConfig } from "@flow-state-dev/core/types";
import { ValidationError } from "../src/errors/flow-error";
import {
  normalizeResourceDefault,
  normalizeResourceState,
  parseResourceWriteState
} from "../src/resources/normalize-resource-state";

/** A resource config carrying only the fields these normalizers read. */
function config(
  stateSchema: z.ZodTypeAny,
  defaultValue?: unknown
): ResourceConfig {
  return { stateSchema, default: defaultValue } as unknown as ResourceConfig;
}

describe("normalizeResourceDefault", () => {
  it("prefers a declared object default over anything the schema yields", () => {
    const schema = z.object({ n: z.number().default(1) });
    expect(normalizeResourceDefault(config(schema, { n: 99 }))).toEqual({ n: 99 });
  });

  it("clones the declared default so callers cannot mutate the shared config", () => {
    const declared = { nested: { count: 0 } };
    const result = normalizeResourceDefault(config(z.object({}), declared));

    (result as { nested: { count: number } }).nested.count = 7;

    expect(declared.nested.count).toBe(0);
  });

  it("ignores a non-object default and falls through to the schema", () => {
    const schema = z.object({ n: z.number().default(1) });
    expect(normalizeResourceDefault(config(schema, "not-an-object"))).toEqual({ n: 1 });
  });

  it("parses undefined before {} — a schema that only accepts {} still resolves", () => {
    const schema = z.object({ n: z.number() });
    expect(normalizeResourceDefault(config(schema))).toEqual({});
  });

  it("returns {} when the schema accepts neither undefined nor {}", () => {
    const schema = z.object({ required: z.string() });
    expect(normalizeResourceDefault(config(schema))).toEqual({});
  });
});

describe("normalizeResourceState", () => {
  it("returns the persisted value when it validates", () => {
    const schema = z.object({ n: z.number() });
    expect(normalizeResourceState(config(schema), { n: 5 })).toEqual({ n: 5 });
  });

  it("falls back to the default when the persisted value is rejected", () => {
    const schema = z.object({ n: z.number().default(1) });
    expect(normalizeResourceState(config(schema, { n: 42 }), { n: "nope" })).toEqual({
      n: 42
    });
  });

  it("falls back to the default when a task-shaped resource is stored with a status the schema rejects", () => {
    const taskShaped = z.object({
      id: z.string(),
      goal: z.string(),
      status: z.enum(["pending", "in_progress", "held", "completed", "errored", "cancelled"]),
      attempts: z.number(),
    });
    const stored = { id: "t", goal: "t", status: "blocked", attempts: 0 };
    expect(normalizeResourceState(config(taskShaped), stored)).toEqual({});
  });

  it("reads a map of task-shaped values as empty when one value has a status the schema rejects", () => {
    // The siblings are valid, and still go: the parse is of the whole value, not per entry.
    const status = z.enum(["pending", "completed"]);
    const tasks = z.object({ tasks: z.record(z.string(), z.object({ status })).default({}) });
    const stored = { tasks: { current: { status: "pending" }, old: { status: "in_progress" } } };
    expect(normalizeResourceState(config(tasks), stored)).toEqual({ tasks: {} });
    // Declared with `z.unknown()` values, the map reads whole.
    const loose = z.object({ tasks: z.record(z.string(), z.unknown()).default({}) });
    expect(normalizeResourceState(config(loose), stored)).toEqual(stored);
  });

  it("falls back to the default when nothing is persisted", () => {
    const schema = z.object({ n: z.number().default(1) });
    expect(normalizeResourceState(config(schema), undefined)).toEqual({ n: 1 });
  });

  it("never surfaces a non-object, even when the schema would accept one", () => {
    const schema = z.union([z.object({ n: z.number() }), z.string()]);
    expect(normalizeResourceState(config(schema), "a string")).toEqual({});
  });
});

describe("parseResourceWriteState", () => {
  it("returns the parsed object when the write validates", () => {
    const schema = z.object({ n: z.number().nonnegative(), keep: z.string() });
    expect(parseResourceWriteState(schema, { n: 5, keep: "ok" }, "counter")).toEqual({
      n: 5,
      keep: "ok"
    });
  });

  it("throws ValidationError and does not return a default on refinement failure", () => {
    const schema = z.object({ n: z.number().nonnegative(), keep: z.string() });
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "ok" }, "counter")).toThrow(
      ValidationError
    );
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "ok" }, "counter")).toThrow(
      /Resource "counter" write failed stateSchema validation at "n"/
    );
  });

  it("throws when the schema accepts a non-object", () => {
    const schema = z.union([z.object({ n: z.number() }), z.string()]);
    expect(() => parseResourceWriteState(schema, "a string", "counter")).toThrow(
      /parsed value is not a JSON object/
    );
  });

  it("persists schema-valid null as {} — the documented nullable-single reset", () => {
    const schema = z.object({ ticker: z.string() }).nullable();
    expect(parseResourceWriteState(schema, null, "priceHistory")).toEqual({});
  });

  it("still throws when a nullable schema rejects a partial object", () => {
    const schema = z.object({ ticker: z.string(), range: z.string() }).nullable();
    expect(() => parseResourceWriteState(schema, { ticker: "NVDA" }, "priceHistory")).toThrow(
      ValidationError
    );
    expect(() => parseResourceWriteState(schema, { ticker: "NVDA" }, "priceHistory")).toThrow(
      /at "range"/
    );
  });

  it("rejects a write that only succeeds via a top-level `.catch()` fallback", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "schema-default" });
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "DO-NOT-LOSE" }, "row")).toThrow(
      ValidationError
    );
  });

  it("peels consecutive top-level `.catch()` wrappers before validating the write", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "inner-default" })
      .catch({ n: 0, keep: "outer-default" });
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "DO-NOT-LOSE" }, "row")).toThrow(
      ValidationError
    );
  });

  it("still applies a field-level `.catch()` as ordinary write normalization", () => {
    const schema = z.object({
      n: z.number().nonnegative().catch(0),
      keep: z.string()
    });
    expect(parseResourceWriteState(schema, { n: -1, keep: "ok" }, "row")).toEqual({
      n: 0,
      keep: "ok"
    });
  });

  it("clears a nullable catch-wrapped schema without treating the fallback as a write", () => {
    // `setState(null)` takes the nullable-clear branch, then re-parses `{}`
    // for the fixed-point check. That second parse must use the same peel —
    // otherwise a top-level catch can "succeed" on `{}` with a fallback that
    // the drifting inner schema then moves, and a documented reset throws.
    const schema = z
      .object({ n: z.number().transform((v) => v + 1) })
      .nullable()
      .catch({ n: 0 });
    expect(parseResourceWriteState(schema, null, "row")).toEqual({});
  });

  it("rejects a write that only succeeds via `.catch()` under `.nullable()`", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "schema-default" })
      .nullable();
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "DO-NOT-LOSE" }, "row")).toThrow(
      ValidationError
    );
  });

  it("still clears null when `.catch()` sits under `.nullable()`", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "schema-default" })
      .nullable();
    expect(parseResourceWriteState(schema, null, "row")).toEqual({});
  });

  it("rejects a write that only succeeds via `.catch()` under `.default()`", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "schema-default" })
      .default({ n: 0, keep: "schema-default" });
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "DO-NOT-LOSE" }, "row")).toThrow(
      ValidationError
    );
  });

  it("rejects a write that only succeeds via `.catch()` under `.readonly()`", () => {
    const schema = z
      .object({ n: z.number().nonnegative(), keep: z.string() })
      .catch({ n: 0, keep: "schema-default" })
      .readonly();
    expect(() => parseResourceWriteState(schema, { n: -1, keep: "DO-NOT-LOSE" }, "row")).toThrow(
      ValidationError
    );
  });
});

/**
 * A schema that sends an object to `null` — here, "no `phase` yet" means no
 * state. Before this was refused, the null took the documented-reset branch and
 * every such write reported success while storing `{}`: the caller's value was
 * gone, and reading back showed the cleared form, so nothing surfaced the loss.
 */
describe("parseResourceWriteState — a non-null write the schema parses to null", () => {
  const phaseless = z
    .object({ phase: z.number().optional(), tag: z.string().optional() })
    .transform((value) => (value.phase === undefined ? null : value));

  it("refuses the write instead of storing the cleared form", () => {
    expect(() => parseResourceWriteState(phaseless, { tag: "x" }, "wizard")).toThrow(
      ValidationError
    );
    expect(() => parseResourceWriteState(phaseless, { tag: "x" }, "wizard")).toThrow(
      /Resource "wizard" write failed stateSchema validation: .*parsed .* to null/
    );
  });

  it("refuses the empty object too — the seed a bare create supplies", () => {
    expect(() => parseResourceWriteState(phaseless, {}, "wizard/a")).toThrow(ValidationError);
  });

  it("still stores a write the same schema parses to an object", () => {
    expect(parseResourceWriteState(phaseless, { phase: 1, tag: "x" }, "wizard")).toEqual({
      phase: 1,
      tag: "x"
    });
  });

  it("still treats an explicit `null` as the reset", () => {
    // The caller asked for null and got the cleared form — nothing was lost.
    const resettable = phaseless.nullable();
    expect(parseResourceWriteState(resettable, null, "wizard")).toEqual({});
  });
});

/**
 * The fixed-point guard, at unit tier and through the public write parse — the
 * seam every caller actually uses, so these fail if the guard stops being wired
 * as well as if it stops working. The drift suite drives the same guard through
 * the real registry; these pin the three ways a re-parse can fail the test,
 * because each one sends the schema's author somewhere different and only the
 * first has a field to name.
 */
describe("parseResourceWriteState — fixed point", () => {
  /** Moves `n` again on every pass — the shape the guard exists to reject. */
  const drifting = z.object({ n: z.number().transform((v) => v + 1) });

  it("returns the value when re-parsing leaves it alone", () => {
    const schema = z.object({ n: z.number(), tag: z.string().default("") });
    expect(parseResourceWriteState(schema, { n: 1 }, "counter")).toEqual({
      n: 1,
      tag: ""
    });
  });

  it("names the field the second parse moved", () => {
    expect(() => parseResourceWriteState(drifting, { n: 0 }, "counter")).toThrow(ValidationError);
    expect(() => parseResourceWriteState(drifting, { n: 0 }, "counter")).toThrow(
      /Resource "counter" write failed stateSchema validation at "n"/
    );
  });

  it("names the path when the second parse fails outright", () => {
    // A type-changing transform: the output no longer satisfies the input type,
    // so the re-parse errors rather than returning a different value.
    const retyping = z.object({ n: z.string().transform(Number) });
    expect(() => parseResourceWriteState(retyping, { n: "1" }, "counter")).toThrow(/at "n"/);
  });

  it("rejects — rather than crashing — when the second parse yields a non-object", () => {
    // A conditional transform that collapses its own output: `{phase:0}` parses
    // to `{phase:1}`, which parses to `null`. There is no moved field to name.
    const collapsing = z
      .object({ phase: z.number() })
      .transform((value) => (value.phase === 0 ? { phase: 1 } : null));

    expect(() => parseResourceWriteState(collapsing, { phase: 0 }, "wizard")).toThrow(
      ValidationError
    );
    // And it says what actually happened, so the author looks at the transform's
    // null branch rather than hunting for a field that moved.
    expect(() => parseResourceWriteState(collapsing, { phase: 0 }, "wizard")).toThrow(
      /Resource "wizard".*re-parsing its own output produced null, not an object/s
    );
  });

  it("skips the second parse when the first one changed nothing", () => {
    // The identity fast path. It is the overwhelming majority of writes, and the
    // reason it is safe to skip is that a schema's parse is a pure function of
    // its input — see the guard's doc comment. One `safeParse` is the write's
    // own; a second would mean the skip is gone.
    const schema = z.object({ n: z.number() });
    const spy = vi.spyOn(schema, "safeParse");
    parseResourceWriteState(schema, { n: 1 }, "counter");
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

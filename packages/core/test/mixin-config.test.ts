/**
 * Tests for open config on mixins (FIX-915): config passed via `.with()`,
 * the config resolver, its composition with presets, base-identity preservation,
 * validation/error paths, diamond conflict detection, and the dynamic-uses
 * runtime rejection.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  defineMixin,
  flattenMixins,
  getBaseMixin,
  mergeMixins,
} from "../src/mixin";
import { generator } from "../src/blocks/generator";

// A representative configured mixin: a schema with an optional (defaulted)
// field, and a resolver that maps the parsed value onto generator context.
const banner = defineMixin({
  name: "banner",
  config: {
    schema: z.object({ note: z.string(), loud: z.boolean().default(false) }),
    resolve: (cfg) => ({ context: [cfg.loud ? cfg.note.toUpperCase() : cfg.note] }),
  },
});

// ---------------------------------------------------------------------------
// Builder — base identity & immutability
// ---------------------------------------------------------------------------

describe("config via .with()", () => {
  it("produces a ref one hop from the base, carrying __config as an own prop", () => {
    const configured = banner.with({ note: "hi" });
    expect(Object.getPrototypeOf(configured)).toBe(banner);
    expect(getBaseMixin(configured as never)).toBe(banner);
    expect(Object.prototype.hasOwnProperty.call(configured, "__config")).toBe(true);
    expect((configured as { __config: unknown }).__config).toEqual({ note: "hi" });
  });

  it("does not mutate the base mixin", () => {
    banner.with({ note: "hi" });
    expect("__config" in banner).toBe(false);
  });

  it("dedups a base against its configured ref by identity (diamond)", () => {
    const configured = banner.with({ note: "hi" });
    const parentA = defineMixin({ name: "pa", uses: [configured] });
    const parentB = defineMixin({ name: "pb", uses: [configured] });
    const flat = flattenMixins([parentA, parentB]);
    // banner appears once despite two paths reaching it.
    expect(flat.filter((c) => getBaseMixin(c as never).name === "banner")).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Resolver output reaches the merged surface (the goal)
// ---------------------------------------------------------------------------

describe("config resolver → merged surface", () => {
  it("resolver output merges into contextEntries", () => {
    const merged = mergeMixins([banner.with({ note: "hello-915", loud: true })], "generator");
    expect(merged.contextEntries).toContain("HELLO-915");
  });

  it("the parsed (z.output) value is passed to the resolver — defaulted field present", () => {
    // `loud` omitted at the call site; the resolver still sees the default.
    const merged = mergeMixins([banner.with({ note: "hello-915" })], "generator");
    expect(merged.contextEntries).toContain("hello-915");
  });

  it("resolver-emitted tools merge into toolEntries", () => {
    const toolMixin = defineMixin({
      name: "tooler",
      config: {
        schema: z.object({ id: z.string() }),
        resolve: (cfg) => ({ tools: [{ name: `tool-${cfg.id}` } as never] }),
      },
    });
    const merged = mergeMixins([toolMixin.with({ id: "a" })], "generator");
    expect(merged.toolEntries).toHaveLength(1);
  });

  it("resolver-contributed sessionStateSchema is merged", () => {
    const stateMixin = defineMixin({
      name: "stateful",
      config: {
        schema: z.object({ on: z.boolean() }),
        resolve: () => ({ sessionStateSchema: z.object({ flag: z.boolean() }) }),
      },
    });
    const merged = mergeMixins([stateMixin.with({ on: true })], "generator");
    expect(merged.sessionStateSchema).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// Resolver sees active preset names (owns override-vs-add semantics)
// ---------------------------------------------------------------------------

describe("resolver ctx.presets", () => {
  // A skills-like mixin: a flag preset plus config; the resolver reads the
  // active preset set to decide how the config value is applied.
  const skills = defineMixin({
    name: "skills-like",
    presets: {
      dynamicActivation: {},
      default: [],
    },
    config: {
      schema: z.object({ allowed: z.array(z.string()).default([]) }),
      resolve: (cfg, ctx) => ({
        context: [
          `${ctx.presets.has("dynamicActivation") ? "dynamic" : "static"}:${cfg.allowed.join(",")}`,
        ],
      }),
    },
  });

  it("resolver sees no preset active by default", () => {
    const merged = mergeMixins([skills.with({ allowed: ["research"] })], "generator");
    expect(merged.contextEntries).toContain("static:research");
  });

  it("resolver sees a preset turned on in the same .with() bag", () => {
    const merged = mergeMixins(
      [skills.with({ allowed: ["research"], dynamicActivation: true })],
      "generator",
    );
    expect(merged.contextEntries).toContain("dynamic:research");
  });
});

// ---------------------------------------------------------------------------
// Composition with presets — one bag (chaining is covered in mixin-with)
// ---------------------------------------------------------------------------

describe("config and presets together", () => {
  const both = defineMixin({
    name: "both",
    presets: { extra: {}, default: [] },
    config: {
      schema: z.object({ note: z.string() }),
      resolve: (cfg, ctx) => ({ context: [`${cfg.note}:${ctx.presets.has("extra")}`] }),
    },
  });

  it("one bag carries both fields, one hop from base", () => {
    const ref = both.with({ note: "x", extra: true });
    expect(getBaseMixin(ref as never)).toBe(both);
    expect(Object.prototype.hasOwnProperty.call(ref, "__config")).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(ref, "__presetOverrides")).toBe(true);
  });

  it("produces the merged surface of config and preset together", () => {
    const merged = mergeMixins([both.with({ note: "x", extra: true })], "generator");
    expect(merged.contextEntries).toContain("x:true");
  });
});

// ---------------------------------------------------------------------------
// Validation & error paths
// ---------------------------------------------------------------------------

describe("config validation errors", () => {
  it("throws on invalid config against the schema", () => {
    expect(() =>
      mergeMixins([banner.with({ note: 123 as never })], "generator"),
    ).toThrow(/Invalid config for mixin "banner"/);
  });

  it("runs the resolver with defaults when the schema accepts an absent value", () => {
    const defaulted = defineMixin({
      name: "defaulted",
      config: {
        schema: z.object({ label: z.string().default("fallback") }).default({}),
        resolve: (cfg) => ({ context: [cfg.label] }),
      },
    });
    // No .with() call — top-level .default({}) lets the resolver run.
    const merged = mergeMixins([defaulted], "generator");
    expect(merged.contextEntries).toContain("fallback");
  });

  it("throws when a schema that rejects undefined is used without .with()", () => {
    // banner's schema requires `note`, so an absent value is a build-time error.
    expect(() => mergeMixins([banner], "generator")).toThrow(
      /Mixin "banner" requires configuration: call .with\(\)/,
    );
  });

  it("throws when schemaless config is used without .with()", () => {
    const schemaless = defineMixin({
      name: "schemaless",
      config: { resolve: (cfg: { note: string }) => ({ context: [cfg.note] }) },
    });
    expect(() => mergeMixins([schemaless], "generator")).toThrow(
      /declares schemaless config and must be configured with .with\(\)/,
    );
  });

  it("runs a schemaless resolver when .with() is provided", () => {
    const schemaless = defineMixin({
      name: "schemaless-ok",
      config: { resolve: (cfg: { note: string }) => ({ context: [cfg.note] }) },
    });
    const merged = mergeMixins([schemaless.with({ note: "raw" })], "generator");
    expect(merged.contextEntries).toContain("raw");
  });

  it("wraps a resolver throw with the mixin name", () => {
    const boom = defineMixin({
      name: "boom",
      config: {
        schema: z.object({}).default({}),
        resolve: () => {
          throw new Error("kaboom");
        },
      },
    });
    expect(() => mergeMixins([boom], "generator")).toThrow(
      /Config resolver for mixin "boom" threw: kaboom/,
    );
  });

  it("reports a block-kind guard against the config source, not a preset", () => {
    // banner's resolver emits `context`, which is generator-only.
    expect(() => mergeMixins([banner.with({ note: "x" })], "handler")).toThrow(
      /Mixin "banner" config declares context/,
    );
  });
});

// ---------------------------------------------------------------------------
// Diamond conflict detection
// ---------------------------------------------------------------------------

describe("diamond config conflict", () => {
  const child = defineMixin({
    name: "child",
    config: {
      schema: z.object({ note: z.string() }),
      resolve: (cfg) => ({ context: [cfg.note] }),
    },
  });

  it("identical config on two diamond paths dedups", () => {
    const parentA = defineMixin({ name: "pa", uses: [child.with({ note: "x" })] });
    const parentB = defineMixin({ name: "pb", uses: [child.with({ note: "x" })] });
    expect(() => flattenMixins([parentA, parentB])).not.toThrow();
  });

  it("conflicting config on two diamond paths throws", () => {
    const parentA = defineMixin({ name: "pa", uses: [child.with({ note: "x" })] });
    const parentB = defineMixin({ name: "pb", uses: [child.with({ note: "y" })] });
    expect(() => flattenMixins([parentA, parentB])).toThrow(
      /Conflicting config for mixin "child"/,
    );
  });

  it("semantically-equal config dedups (omitting a defaulted field is not a conflict)", () => {
    // Both parse to { note: "x", loud: false } despite different raw inputs.
    const parentA = defineMixin({ name: "pa", uses: [banner.with({ note: "x" })] });
    const parentB = defineMixin({
      name: "pb",
      uses: [banner.with({ note: "x", loud: false })],
    });
    expect(() => flattenMixins([parentA, parentB])).not.toThrow();
  });

  it("bare vs .with({}) dedups on a top-level-defaulted schema", () => {
    const defaulted = defineMixin({
      name: "defaulted",
      config: {
        schema: z.object({ label: z.string().default("x") }).default({}),
        resolve: (cfg) => ({ context: [cfg.label] }),
      },
    });
    // One path uses it bare, the other with an empty config — both parse to
    // { label: "x" }, so this is not a conflict.
    const parentA = defineMixin({ name: "pa", uses: [defaulted] });
    const parentB = defineMixin({ name: "pb", uses: [defaulted.with({})] });
    expect(() => flattenMixins([parentA, parentB])).not.toThrow();
  });

  it("schemaless bare vs .with(undefined) is a deterministic conflict (not order-dependent)", () => {
    const schemaless = defineMixin({
      name: "sl",
      config: { resolve: (cfg: unknown) => ({ context: [String(cfg)] }) },
    });
    const parentA = defineMixin({ name: "pa", uses: [schemaless] });
    const parentB = defineMixin({
      name: "pb",
      uses: [schemaless.with(undefined as never)],
    });
    // Bare is a mandatory-config error; .with(undefined) runs the resolver —
    // they resolve differently, so the diamond throws regardless of visit order.
    expect(() => flattenMixins([parentA, parentB])).toThrow(
      /Conflicting config for mixin "sl"/,
    );
    expect(() => flattenMixins([parentB, parentA])).toThrow(
      /Conflicting config for mixin "sl"/,
    );
  });
});

// ---------------------------------------------------------------------------
// Dynamic-uses configured ref — rejected at request time
// ---------------------------------------------------------------------------

describe("configured ref via dynamic uses", () => {
  it("is rejected at runtime through the generator dynamic path", async () => {
    const gen = generator({
      name: "dyn",
      model: "intent/utility",
      prompt: "p",
      uses: [() => [banner.with({ note: "x" })]],
    });
    const context = (gen.config as unknown as { context: Array<(i: unknown, c: unknown) => unknown> }).context;
    const dynamicResolver = context[context.length - 1];
    await expect(dynamicResolver({}, {} as never)).rejects.toThrow(
      /Mixin "banner" declares open config but was reached through a dynamic/,
    );
  });
});

// ---------------------------------------------------------------------------
// The generator's assembled context — the surface a configured mixin is
// for. The merged-surface tests above stop at `mergeMixins`; these build
// a real generator and read what it will hand the model.
// ---------------------------------------------------------------------------

describe("config reaches a generator's assembled context", () => {
  const shouting = defineMixin({
    name: "banner",
    presets: { shout: {}, default: [] },
    config: {
      schema: z.object({ note: z.string(), loud: z.boolean().default(false) }),
      resolve: (cfg, ctx) => ({ context: [cfg.loud || ctx.presets.has("shout") ? cfg.note.toUpperCase() : cfg.note] }),
    },
  });
  const note = "hello-915";

  /** The string entries of a built generator's context slot. */
  const assembled = (uses: Parameters<typeof generator>[0]["uses"]): string[] => {
    const gen = generator({ name: "g", model: "openai/gpt-5.4-mini", prompt: "p", uses });
    const context = (gen.config as { context?: unknown }).context;
    return (Array.isArray(context) ? context : [context]).filter((v): v is string => typeof v === "string");
  };

  it("an explicit config value reaches the assembled context", () => {
    expect(assembled([shouting.with({ note, loud: true })])).toContain(note.toUpperCase());
  });

  it("a defaulted field is honoured: loud defaults to false", () => {
    const context = assembled([shouting.with({ note })]);
    expect(context).toContain(note);
    expect(context).not.toContain(note.toUpperCase());
  });

  it("a preset turned on reconciles against the config value", () => {
    expect(assembled([shouting.with({ note, shout: true })])).toContain(note.toUpperCase());
  });
});

/**
 * Integration tests for the mixin system's block integration.
 *
 * Verifies that mixins declared via `uses` on block factories correctly
 * merge resources, state schemas, targets, and presets into the block's
 * effective config. Also covers preset integration, block-kind compatibility
 * enforcement, and transitive mixin composition.
 */
import { describe, it, expect } from "vitest";
import { z } from "zod";
import { defineMixin } from "../src/mixin";
import { defineResource } from "../src/types/resource";
import { handler } from "../src/blocks/handler";
import { generator } from "../src/blocks/generator";
import { router } from "../src/blocks/router";
import { sequencer } from "../src/blocks/sequencer";

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------

const res1 = defineResource({
  scope: "session",
  stateSchema: z.object({ value: z.string() }),
});

const res2 = defineResource({
  scope: "user",
  stateSchema: z.object({ count: z.number() }),
});

const res3 = defineResource({
  scope: "org",
  stateSchema: z.object({ flag: z.boolean() }),
});

// ---------------------------------------------------------------------------
// Handler with uses
// ---------------------------------------------------------------------------

describe("handler with uses", () => {
  it("mixin resources appear in declaredResources", () => {
    const mixin = defineMixin({
      name: "mixin1",
      resources: { res1 },
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
  });

  it("multiple mixin resources merge correctly", () => {
    const mixinA = defineMixin({
      name: "mixinA",
      resources: { res1 },
    });
    const mixinB = defineMixin({
      name: "mixinB",
      resources: { res2 },
    });

    const block = handler({
      name: "test",
      uses: [mixinA, mixinB],
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBe(res2);
  });

  it("mixin resource + block resource (same ref) deduplicates", () => {
    const mixin = defineMixin({
      name: "cap-dedup",
      resources: { res1 },
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      resources: { res1 },
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    // Should only appear once (same reference)
    expect(Object.keys(block.declaredResources!)).toHaveLength(1);
  });

  it("mixin resource + block resource (different ref) throws", () => {
    const mixin = defineMixin({
      name: "cap-conflict",
      resources: { res1 },
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixin],
        resources: { res1: res2 },
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("Resource conflict");
  });
});

// ---------------------------------------------------------------------------
// Generator with uses
// ---------------------------------------------------------------------------

describe("generator with uses", () => {
  it("mixin resources appear in declaredResources", () => {
    const mixin = defineMixin({
      name: "gen-cap",
      resources: { res1 },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      model: "intent/utility",
      prompt: "test",
    });

    expect(gen.declaredResources?.res1).toBe(res1);
  });

  it("preset declaring resources merges into declaredResources", () => {
    const mixin = defineMixin({
      name: "gen-preset-cap",
      resources: { res1 },
      presets: {
        extra: { resources: { res2 } },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      model: "intent/utility",
      prompt: "test",
    });

    expect(gen.declaredResources?.res1).toBe(res1);
    expect(gen.declaredResources?.res2).toBe(res2);
  });

  it("active preset is skipped when opted out via .with({ name: false })", () => {
    const mixin = defineMixin({
      name: "gen-optout",
      resources: { res1 },
      presets: {
        extra: { resources: { res2 } },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin.with({ extra: false })],
      model: "intent/utility",
      prompt: "test",
    });

    // Required surface still present
    expect(gen.declaredResources?.res1).toBe(res1);
    // Opted-out preset's resources should not appear
    expect(gen.declaredResources?.res2).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Sequencer with uses
// ---------------------------------------------------------------------------

describe("sequencer with uses", () => {
  it("mixin resources appear on sequencer declaredResources", () => {
    const mixin = defineMixin({
      name: "seq-cap",
      resources: { res1 },
    });

    const seq = sequencer({ name: "test", uses: [mixin] });

    expect(seq.declaredResources?.res1).toBe(res1);
  });

  it("mixin resources + step resources both appear", () => {
    const mixin = defineMixin({
      name: "seq-cap-plus-step",
      resources: { res1 },
    });

    const step = handler({
      name: "step-block",
      resources: { res2 },
      execute: (v) => v,
    });

    const pipeline = sequencer({ name: "test", uses: [mixin] }).step(step);

    expect(pipeline.declaredResources?.res1).toBe(res1);
    expect(pipeline.declaredResources?.res2).toBe(res2);
  });

  it("same mixin used on sequencer AND a step deduplicates resources", () => {
    const mixin = defineMixin({
      name: "shared-cap",
      resources: { res1 },
    });

    const step = handler({
      name: "step-block",
      uses: [mixin],
      execute: (v) => v,
    });

    const pipeline = sequencer({ name: "test", uses: [mixin] }).step(step);

    expect(pipeline.declaredResources?.res1).toBe(res1);
    // Same reference, so only one entry
    expect(Object.keys(pipeline.declaredResources!)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Router with uses
// ---------------------------------------------------------------------------

describe("router with uses", () => {
  it("mixin resources appear in router declaredResources", () => {
    const mixin = defineMixin({
      name: "router-cap",
      resources: { res1 },
    });

    const routeBlock = handler({
      name: "route-a",
      execute: () => "a",
    });

    const rt = router({
      name: "test",
      uses: [mixin],
      routes: [routeBlock],
      execute: () => routeBlock,
    });

    expect(rt.declaredResources?.res1).toBe(res1);
  });

  it("mixin resources merge with route block resources", () => {
    const mixin = defineMixin({
      name: "router-cap-merge",
      resources: { res1 },
    });

    const routeBlock = handler({
      name: "route-a",
      resources: { res2 },
      execute: () => "a",
    });

    const rt = router({
      name: "test",
      uses: [mixin],
      routes: [routeBlock],
      execute: () => routeBlock,
    });

    expect(rt.declaredResources?.res1).toBe(res1);
    expect(rt.declaredResources?.res2).toBe(res2);
  });
});

// ---------------------------------------------------------------------------
// Block-kind compatibility
// ---------------------------------------------------------------------------

describe("block-kind compatibility", () => {
  it("generator-only preset (with context) on handler throws", () => {
    const mixin = defineMixin({
      name: "gen-only-ctx",
      presets: {
        withCtx: { context: () => "some context" },
      },
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixin],
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("context is only valid on generator blocks");
  });

  it("generator-only preset (with tools) on router throws", () => {
    const toolBlock = handler({
      name: "my-tool",
      execute: () => "tool result",
    });

    const mixin = defineMixin({
      name: "gen-only-tools",
      presets: {
        withTools: { tools: [toolBlock] },
      },
    });

    const routeBlock = handler({
      name: "route-a",
      execute: () => "a",
    });

    expect(() =>
      router({
        name: "test",
        uses: [mixin],
        routes: [routeBlock],
        execute: () => routeBlock,
      })
    ).toThrow("tools is only valid on generator blocks");
  });

  it("sequencer-only preset (sequencerStateSchema) on handler throws", () => {
    const mixin = defineMixin({
      name: "seq-only",
      presets: {
        seqState: { sequencerStateSchema: z.object({ step: z.number() }) },
      },
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixin],
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("sequencerStateSchema is only valid on sequencer blocks");
  });

  it("resource-only preset works on all block kinds", () => {
    const mixin = defineMixin({
      name: "res-only",
      presets: {
        resources: { resources: { res1 } },
      },
    });

    const routeBlock = handler({
      name: "route-a",
      execute: () => "a",
    });

    // Handler
    const h = handler({
      name: "h",
      uses: [mixin],
      execute: async () => ({}),
    });
    expect(h.declaredResources?.res1).toBe(res1);

    // Generator
    const g = generator({
      name: "g",
      uses: [mixin],
      model: "intent/utility",
      prompt: "test",
    });
    expect(g.declaredResources?.res1).toBe(res1);

    // Sequencer
    const s = sequencer({ name: "s", uses: [mixin] });
    expect(s.declaredResources?.res1).toBe(res1);

    // Router
    const r = router({
      name: "r",
      uses: [mixin],
      routes: [routeBlock],
      execute: () => routeBlock,
    });
    expect(r.declaredResources?.res1).toBe(res1);
  });
});

// ---------------------------------------------------------------------------
// Preset end-to-end
// ---------------------------------------------------------------------------

describe("preset end-to-end", () => {
  it("default-all-on (no default array) — all presets active, resources merged", () => {
    const mixin = defineMixin({
      name: "all-on",
      presets: {
        alpha: { resources: { res1 } },
        beta: { resources: { res2 } },
      },
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBe(res2);
  });

  it("explicit default array — only listed presets active", () => {
    const mixin = defineMixin({
      name: "explicit-default",
      presets: {
        alpha: { resources: { res1 } },
        beta: { resources: { res2 } },
        default: ["alpha"],
      },
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBeUndefined();
  });

  it(".with({ nonDefault: true }) adds non-default preset", () => {
    const mixin = defineMixin({
      name: "add-non-default",
      presets: {
        alpha: { resources: { res1 } },
        beta: { resources: { res2 } },
        default: ["alpha"],
      },
    });

    const block = handler({
      name: "test",
      uses: [mixin.with({ beta: true })],
      execute: async () => ({}),
    });

    // Both alpha (default) and beta (opted in) should be active
    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBe(res2);
  });

  it(".with({ defaultPreset: false }) removes default preset", () => {
    const mixin = defineMixin({
      name: "remove-default",
      presets: {
        alpha: { resources: { res1 } },
        beta: { resources: { res2 } },
      },
    });

    const block = handler({
      name: "test",
      uses: [mixin.with({ alpha: false })],
      execute: async () => ({}),
    });

    // alpha was disabled, beta should still be active
    expect(block.declaredResources?.res1).toBeUndefined();
    expect(block.declaredResources?.res2).toBe(res2);
  });
});

// ---------------------------------------------------------------------------
// Mixin composition
// ---------------------------------------------------------------------------

describe("mixin composition", () => {
  it("mixin A uses B — block using A gets B's + A's resources", () => {
    const mixinB = defineMixin({
      name: "mixinB",
      resources: { res1 },
    });

    const mixinA = defineMixin({
      name: "mixinA",
      uses: [mixinB],
      resources: { res2 },
    });

    const block = handler({
      name: "test",
      uses: [mixinA],
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBe(res2);
  });

  it("diamond: A uses B, C uses B — B installed once", () => {
    const mixinB = defineMixin({
      name: "shared-B",
      resources: { res1 },
    });

    const mixinA = defineMixin({
      name: "mixinA",
      uses: [mixinB],
      resources: { res2 },
    });

    const mixinC = defineMixin({
      name: "mixinC",
      uses: [mixinB],
      resources: { res3 },
    });

    const block = handler({
      name: "test",
      uses: [mixinA, mixinC],
      execute: async () => ({}),
    });

    // B's resource should appear exactly once
    expect(block.declaredResources?.res1).toBe(res1);
    // A's and C's resources should also be present
    expect(block.declaredResources?.res2).toBe(res2);
    expect(block.declaredResources?.res3).toBe(res3);
    // res1 + res2 + res3 — three accessor keys total
    expect(Object.keys(block.declaredResources!)).toHaveLength(3);
  });

  it("three-level: A uses B, B uses C — block using A gets C + B + A resources", () => {
    const mixinC = defineMixin({
      name: "level-C",
      resources: { res3 },
    });

    const mixinB = defineMixin({
      name: "level-B",
      uses: [mixinC],
      resources: { res2 },
    });

    const mixinA = defineMixin({
      name: "level-A",
      uses: [mixinB],
      resources: { res1 },
    });

    const block = handler({
      name: "test",
      uses: [mixinA],
      execute: async () => ({}),
    });

    expect(block.declaredResources?.res1).toBe(res1);
    expect(block.declaredResources?.res2).toBe(res2);
    expect(block.declaredResources?.res3).toBe(res3);
  });

  it("factory mixin: mixinFactory({ scope: 'session' }) works", () => {
    function mixinFactory(opts: { scope: "session" | "user" | "org" }) {
      // The scope is now intrinsic to defineResource. Pick the right resource
      // for the requested scope and install it under a flat accessor key.
      const resourceForScope =
        opts.scope === "session" ? res1
        : opts.scope === "user" ? res2
        : res3;

      return defineMixin({
        name: `factory-${opts.scope}`,
        resources: { picked: resourceForScope },
      });
    }

    const sessionMixin = mixinFactory({ scope: "session" });
    const block = handler({
      name: "test",
      uses: [sessionMixin],
      execute: async () => ({}),
    });

    expect(block.declaredResources?.picked).toBe(res1);
    expect(Object.keys(block.declaredResources!)).toEqual(["picked"]);
  });
});

// ---------------------------------------------------------------------------
// Resolved mixins stored on config
// ---------------------------------------------------------------------------

describe("resolved mixins stored on config", () => {
  it("blockDef.config.__resolvedMixins is an array of flattened mixins", () => {
    const mixinB = defineMixin({
      name: "inner-cap",
      resources: { res1 },
    });

    const mixinA = defineMixin({
      name: "outer-cap",
      uses: [mixinB],
      resources: { res2 },
    });

    const block = handler({
      name: "test",
      uses: [mixinA],
      execute: async () => ({}),
    });

    const resolved = (block.config as any).__resolvedMixins;
    expect(Array.isArray(resolved)).toBe(true);
    // Flattened: inner-cap first (dependency), then outer-cap
    expect(resolved).toHaveLength(2);
    const names = resolved.map((c: any) => c.name);
    expect(names).toContain("inner-cap");
    expect(names).toContain("outer-cap");
    expect(names.indexOf("inner-cap")).toBeLessThan(names.indexOf("outer-cap"));
  });
});

// ---------------------------------------------------------------------------
// Mixin-provided generator singletons (model, providerOptions, caching)
// ---------------------------------------------------------------------------

describe("generator singletons via mixin", () => {
  it("mixin provides model when the block omits it", () => {
    const mixin = defineMixin({
      name: "model-cap",
      presets: {
        default: ["core"],
        core: { model: "intent/utility" },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      prompt: "test",
    });

    expect((gen.config as any).model).toBe("intent/utility");
  });

  it("block-level model wins over mixin model", () => {
    const mixin = defineMixin({
      name: "model-cap",
      presets: {
        default: ["core"],
        core: { model: "intent/utility" },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      model: "intent/chat",
      prompt: "test",
    });

    expect((gen.config as any).model).toBe("intent/chat");
  });

  it("last-wins among mixins (later preset overrides earlier)", () => {
    const mixin = defineMixin({
      name: "model-cap",
      presets: {
        default: ["a", "b"],
        a: { model: "intent/utility" },
        b: { model: "intent/chat" },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      prompt: "test",
    });

    expect((gen.config as any).model).toBe("intent/chat");
  });

  it("throws when neither the block nor any mixin provides a model", () => {
    expect(() =>
      generator({
        name: "test",
        prompt: "test",
      }),
    ).toThrow(/requires a model/);
  });

  it("mixin providerOptions and caching propagate when block omits them", () => {
    const mixin = defineMixin({
      name: "opts-cap",
      presets: {
        default: ["core"],
        core: {
          model: "intent/utility",
          providerOptions: { openai: { reasoningEffort: "medium" } },
          caching: { enabled: true, breakpoints: "auto" },
        },
      },
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      prompt: "test",
    });

    expect((gen.config as any).providerOptions).toEqual({
      openai: { reasoningEffort: "medium" },
    });
    expect((gen.config as any).caching).toEqual({
      enabled: true,
      breakpoints: "auto",
    });
  });

  it("handler with mixin that declares model throws a clear error", () => {
    const mixin = defineMixin({
      name: "bad-cap",
      presets: {
        default: ["core"],
        core: { model: "intent/utility" },
      },
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixin],
        execute: async () => ({}),
      }),
    ).toThrow(/declares model.*only valid on generator/);
  });
});

// ---------------------------------------------------------------------------
// Own state via mixin (FIX-914 PR2)
// ---------------------------------------------------------------------------

describe("own state via mixin (FIX-914 PR2)", () => {
  it("mixin stateSchema becomes the handler's effective ctx.self schema", () => {
    const mixin = defineMixin({
      name: "own-state-cap",
      stateSchema: z.object({ loaded: z.array(z.string()).default([]) }),
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    const stateSchema = (block.config as any).stateSchema;
    expect(stateSchema.parse({})).toEqual({ loaded: [] });
  });

  it("mixin stateSchema merges with the block's own stateSchema (disjoint fields)", () => {
    const mixin = defineMixin({
      name: "own-state-cap-disjoint",
      stateSchema: z.object({ loaded: z.array(z.string()).default([]) }),
    });

    const block = handler({
      name: "test",
      uses: [mixin],
      stateSchema: z.object({ note: z.string().nullable().default(null) }),
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    const stateSchema = (block.config as any).stateSchema;
    expect(stateSchema.parse({})).toEqual({ loaded: [], note: null });
  });

  it("mixin stateSchema + block stateSchema declaring the same field (different reference) throws at build time", () => {
    const mixin = defineMixin({
      name: "own-state-conflict",
      stateSchema: z.object({ count: z.string() }),
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixin],
        stateSchema: z.object({ count: z.number() }),
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("Own-state conflict");
  });

  it("two mixins declaring the same field with different schema references throw at build time", () => {
    const mixinA = defineMixin({
      name: "own-state-a",
      stateSchema: z.object({ count: z.string() }),
    });
    const mixinB = defineMixin({
      name: "own-state-b",
      stateSchema: z.object({ count: z.number() }),
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixinA, mixinB],
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("Own-state conflict");
  });

  it("same field name as differently-shaped nested objects throws (reference-equality catches what a shallow structural check misses)", () => {
    // A shallow structural comparison sees only that both `config` fields are
    // ZodObject and would let `.extend()` silently pick one, diverging from the
    // intersected ctx.self type. Reference-equality rejects it outright.
    const mixinA = defineMixin({
      name: "own-state-nested-a",
      stateSchema: z.object({ config: z.object({ nested: z.object({ a: z.string() }) }) }),
    });
    const mixinB = defineMixin({
      name: "own-state-nested-b",
      stateSchema: z.object({ config: z.object({ nested: z.object({ b: z.number() }) }) }),
    });

    expect(() =>
      handler({
        name: "test",
        uses: [mixinA, mixinB],
        inputSchema: z.any(),
        outputSchema: z.any(),
        execute: async () => ({}),
      })
    ).toThrow("Own-state conflict");
  });

  it("two mixins sharing the same schema reference for a field dedupes (no throw)", () => {
    // Reference-equality: to legitimately share a field, both mixins
    // reference one schema constant — matching how targets/resources dedupe.
    const countField = z.number();
    const mixinA = defineMixin({
      name: "own-state-c",
      stateSchema: z.object({ count: countField }),
    });
    const mixinB = defineMixin({
      name: "own-state-d",
      stateSchema: z.object({ count: countField }),
    });

    const block = handler({
      name: "test",
      uses: [mixinA, mixinB],
      inputSchema: z.any(),
      outputSchema: z.any(),
      execute: async () => ({}),
    });

    expect((block.config as any).stateSchema.parse({ count: 1 })).toEqual({ count: 1 });
  });

  it("generator: mixin stateSchema becomes the effective stateSchema", () => {
    const mixin = defineMixin({
      name: "gen-own-state-cap",
      stateSchema: z.object({ activeSkills: z.array(z.string()).default([]) }),
    });

    const gen = generator({
      name: "test",
      uses: [mixin],
      model: "intent/utility",
      prompt: "test",
    });

    const stateSchema = (gen.config as any).stateSchema;
    expect(stateSchema.parse({})).toEqual({ activeSkills: [] });
  });

  it("router: declaring stateSchema alongside a mixin's contribution merges both", () => {
    const routeA = handler({
      name: "route-a",
      execute: () => ({}),
    });
    const mixin = defineMixin({
      name: "router-own-state-cap",
      stateSchema: z.object({ picks: z.number().default(0) }),
    });

    const pickRouter = router({
      name: "pick",
      uses: [mixin],
      stateSchema: z.object({ note: z.string().nullable().default(null) }),
      routes: [routeA],
      execute: async () => routeA,
    });

    const stateSchema = (pickRouter.config as any).stateSchema;
    expect(stateSchema.parse({})).toEqual({ picks: 0, note: null });
  });

  it("sequencer: mixin stateSchema is wired into the sequencer's effective stateSchema", () => {
    const mixin = defineMixin({
      name: "seq-own-state-cap",
      stateSchema: z.object({ steps: z.number().default(0) }),
    });

    const seq = sequencer({
      name: "seq",
      uses: [mixin],
    });

    const stateSchema = (seq.config as any).stateSchema;
    expect(stateSchema.parse({})).toEqual({ steps: 0 });
  });
});

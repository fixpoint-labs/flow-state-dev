/**
 * Type-level tests for mixin inference.
 *
 * These tests validate that:
 * - ctx.fns resolves to the declared fns return type
 * - ctx.fns is Record<string, never> when uses is absent
 * - Two-mixin intersection produces correct merged namespace
 * - .with() builder only accepts known preset names
 */
import { z } from "zod";
import { defineMixin } from "../src/mixin/define-mixin";
import { defineResource } from "../src/types/resource";
import type { InferMixinFns, UsesEntry } from "../src/mixin/types";
import type { BlockContext } from "../src/types/block";

// ── Resources for testing ────────────────────────────────────────────

const memoryResource = defineResource({
  ref: "memory",
  scope: "session",
  stateSchema: z.object({ entries: z.array(z.string()) })
});

// ── Mixin with fns ──────────────────────────────────────────────

const memoryMixin = defineMixin({
  name: "memory",
  resources: { memories: memoryResource },
  fns: (ctx) => {
    const memories = ctx.resources.memories;
    // @ts-expect-error The mixin declares no holdings resource.
    void ctx.resources.holdings;
    // @ts-expect-error The resource declares string entries.
    void memories.setState({ entries: [123] });
    return {
      remember: (fact: string) => { void fact; },
      recall: (query: string): string[] => { void query; return memories.state.entries; },
    };
  },
});

const analyticsMixin = defineMixin({
  name: "analytics",
  fns: (_ctx: BlockContext) => ({
    track: (event: string, data: Record<string, unknown>) => { void event; void data; },
  }),
});

// ── InferMixinFns with single mixin ─────────────────────────

type SingleMixin = InferMixinFns<readonly [typeof memoryMixin]>;

// Verify the cap has the "memory" namespace
const _singleAccess: SingleMixin["memory"]["remember"] = (fact: string) => { void fact; };
const _singleRecall: SingleMixin["memory"]["recall"] = (query: string): string[] => { void query; return []; };

// ── InferMixinFns with two mixins ──────────────────────────

type TwoMixins = InferMixinFns<readonly [typeof memoryMixin, typeof analyticsMixin]>;

// Both namespaces are accessible
const _twoMemory: TwoMixins["memory"]["remember"] = (fact: string) => { void fact; };
const _twoAnalytics: TwoMixins["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferMixinFns with dynamic uses entries ───────────────────────

const dynamicMemory = (() => [memoryMixin] as const) satisfies UsesEntry;
type DynamicOnlyMixins = InferMixinFns<readonly [typeof dynamicMemory]>;
const _dynamicOnly: DynamicOnlyMixins = {};

type MixedStaticDynamicMixins = InferMixinFns<readonly [typeof analyticsMixin, typeof dynamicMemory]>;
const _mixedStatic: MixedStaticDynamicMixins["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferMixinFns with empty array ───────────────────────────────

type NoMixins = InferMixinFns<readonly []>;
// Should be assignable to empty object
const _empty: NoMixins = {};
void _empty;

// ── .with() builder types (preset keys) ──────────────────────────────

const mixinWithPresets = defineMixin({
  name: "test",
  presets: {
    alpha: {
      resources: { memories: memoryResource },
    },
    beta: {
      sessionStateSchema: z.object({ flag: z.boolean() }),
    },
    default: ["alpha"],
  },
});

// .with() accepts known preset names
const _configured1 = mixinWithPresets.with({ alpha: true });
const _configured2 = mixinWithPresets.with({ beta: false });
const _configured3 = mixinWithPresets.with({ alpha: true, beta: true });

// @ts-expect-error - `gamma` is not a declared preset
mixinWithPresets.with({ gamma: true });

// Function-form override should accept the preset's shape
const _configured4 = mixinWithPresets.with({
  alpha: (preset) => {
    void preset.resources;
    return {};
  },
});

// ── Mixin without fns ───────────────────────────────────────────

const mixinNoFns = defineMixin({
  name: "noFns",
  resources: { memories: memoryResource },
});

type NoFnsMixin = InferMixinFns<readonly [typeof mixinNoFns]>;
// noFns namespace should exist (as Record<string, never>)
const _noFnsAccess: NoFnsMixin["noFns"] = {} as Record<string, never>;
void _noFnsAccess;

// ── Block factory ctx.fns type inference ─────────────────────────────

import { handler } from "../src/blocks/handler";

// Handler with uses — ctx.fns should have the memory namespace
handler({
  name: "cap-typed-handler",
  uses: [memoryMixin] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    // ctx.fns.memory should be typed with remember and recall
    ctx.fns.memory.remember("test");
    const results: string[] = ctx.fns.memory.recall("query");
    void results;
    return {};
  },
});

// Handler with two mixins
handler({
  name: "cap-two",
  uses: [memoryMixin, analyticsMixin] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    ctx.fns.memory.remember("fact");
    ctx.fns.analytics.track("event", { key: "value" });
    return {};
  },
});

// Dynamic entries are allowed in block uses arrays. They are resolved at
// runtime, so only static entries contribute to ctx.fns's compile-time shape.
handler({
  name: "cap-dynamic",
  uses: [analyticsMixin, dynamicMemory] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    ctx.fns.analytics.track("event", { key: "value" });
    return {};
  },
});

// Handler without uses — ctx.fns should be empty
handler({
  name: "no-cap-handler",
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, _ctx) => {
    // _ctx.fns should be {} — no properties
    return {};
  },
});

// Suppress unused variable warnings
void _singleAccess;
void _singleRecall;
void _twoMemory;
void _twoAnalytics;
void _dynamicOnly;
void _mixedStatic;
void _configured1;
void _configured2;
void _configured3;
void _configured4;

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

type SingleCap = InferMixinFns<readonly [typeof memoryMixin]>;

// Verify the cap has the "memory" namespace
const _singleAccess: SingleCap["memory"]["remember"] = (fact: string) => { void fact; };
const _singleRecall: SingleCap["memory"]["recall"] = (query: string): string[] => { void query; return []; };

// ── InferMixinFns with two mixins ──────────────────────────

type TwoCaps = InferMixinFns<readonly [typeof memoryMixin, typeof analyticsMixin]>;

// Both namespaces are accessible
const _twoMemory: TwoCaps["memory"]["remember"] = (fact: string) => { void fact; };
const _twoAnalytics: TwoCaps["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferMixinFns with dynamic uses entries ───────────────────────

const dynamicMemory = (() => [memoryMixin] as const) satisfies UsesEntry;
type DynamicOnlyCaps = InferMixinFns<readonly [typeof dynamicMemory]>;
const _dynamicOnly: DynamicOnlyCaps = {};

type MixedStaticDynamicCaps = InferMixinFns<readonly [typeof analyticsMixin, typeof dynamicMemory]>;
const _mixedStatic: MixedStaticDynamicCaps["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferMixinFns with empty array ───────────────────────────────

type NoCaps = InferMixinFns<readonly []>;
// Should be assignable to empty object
const _empty: NoCaps = {};
void _empty;

// ── .with() builder types (preset keys) ──────────────────────────────

const capWithPresets = defineMixin({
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
const _configured1 = capWithPresets.with({ alpha: true });
const _configured2 = capWithPresets.with({ beta: false });
const _configured3 = capWithPresets.with({ alpha: true, beta: true });

// @ts-expect-error - `gamma` is not a declared preset
capWithPresets.with({ gamma: true });

// Function-form override should accept the preset's shape
const _configured4 = capWithPresets.with({
  alpha: (preset) => {
    void preset.resources;
    return {};
  },
});

// ── Mixin without fns ───────────────────────────────────────────

const capNoFns = defineMixin({
  name: "noFns",
  resources: { memories: memoryResource },
});

type NoFnsCap = InferMixinFns<readonly [typeof capNoFns]>;
// noFns namespace should exist (as Record<string, never>)
const _noFnsAccess: NoFnsCap["noFns"] = {} as Record<string, never>;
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

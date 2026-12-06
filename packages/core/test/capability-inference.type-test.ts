/**
 * Type-level tests for capability inference.
 *
 * These tests validate that:
 * - ctx.cap resolves to the declared fns return type
 * - ctx.cap is Record<string, never> when uses is absent
 * - Two-capability intersection produces correct merged namespace
 * - .with() builder only accepts known preset names
 */
import { z } from "zod";
import { defineCapability } from "../src/capability/define-capability";
import { defineResource } from "../src/types/resource";
import type { InferCapabilities, UsesEntry } from "../src/capability/types";
import type { BlockContext } from "../src/types/block";

// ── Resources for testing ────────────────────────────────────────────

const memoryResource = defineResource({
  ref: "memory",
  scope: "session",
  stateSchema: z.object({ entries: z.array(z.string()) })
});

// ── Capability with fns ──────────────────────────────────────────────

const memoryCapability = defineCapability({
  name: "memory",
  resources: { memories: memoryResource },
  fns: (ctx) => {
    const memories = ctx.resources.memories;
    // @ts-expect-error The capability declares no holdings resource.
    void ctx.resources.holdings;
    // @ts-expect-error The resource declares string entries.
    void memories.setState({ entries: [123] });
    return {
      remember: (fact: string) => { void fact; },
      recall: (query: string): string[] => { void query; return memories.state.entries; },
    };
  },
});

const analyticsCapability = defineCapability({
  name: "analytics",
  fns: (_ctx: BlockContext) => ({
    track: (event: string, data: Record<string, unknown>) => { void event; void data; },
  }),
});

// ── InferCapabilities with single capability ─────────────────────────

type SingleCap = InferCapabilities<readonly [typeof memoryCapability]>;

// Verify the cap has the "memory" namespace
const _singleAccess: SingleCap["memory"]["remember"] = (fact: string) => { void fact; };
const _singleRecall: SingleCap["memory"]["recall"] = (query: string): string[] => { void query; return []; };

// ── InferCapabilities with two capabilities ──────────────────────────

type TwoCaps = InferCapabilities<readonly [typeof memoryCapability, typeof analyticsCapability]>;

// Both namespaces are accessible
const _twoMemory: TwoCaps["memory"]["remember"] = (fact: string) => { void fact; };
const _twoAnalytics: TwoCaps["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferCapabilities with dynamic uses entries ───────────────────────

const dynamicMemory = (() => [memoryCapability] as const) satisfies UsesEntry;
type DynamicOnlyCaps = InferCapabilities<readonly [typeof dynamicMemory]>;
const _dynamicOnly: DynamicOnlyCaps = {};

type MixedStaticDynamicCaps = InferCapabilities<readonly [typeof analyticsCapability, typeof dynamicMemory]>;
const _mixedStatic: MixedStaticDynamicCaps["analytics"]["track"] = (event: string, _data: Record<string, unknown>) => { void event; };

// ── InferCapabilities with empty array ───────────────────────────────

type NoCaps = InferCapabilities<readonly []>;
// Should be assignable to empty object
const _empty: NoCaps = {};
void _empty;

// ── .with() builder types (preset keys) ──────────────────────────────

const capWithPresets = defineCapability({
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

// ── Capability without fns ───────────────────────────────────────────

const capNoFns = defineCapability({
  name: "noFns",
  resources: { memories: memoryResource },
});

type NoFnsCap = InferCapabilities<readonly [typeof capNoFns]>;
// noFns namespace should exist (as Record<string, never>)
const _noFnsAccess: NoFnsCap["noFns"] = {} as Record<string, never>;
void _noFnsAccess;

// ── Block factory ctx.cap type inference ─────────────────────────────

import { handler } from "../src/blocks/handler";

// Handler with uses — ctx.cap should have the memory namespace
handler({
  name: "cap-typed-handler",
  uses: [memoryCapability] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    // ctx.cap.memory should be typed with remember and recall
    ctx.cap.memory.remember("test");
    const results: string[] = ctx.cap.memory.recall("query");
    void results;
    return {};
  },
});

// Handler with two capabilities
handler({
  name: "cap-two",
  uses: [memoryCapability, analyticsCapability] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    ctx.cap.memory.remember("fact");
    ctx.cap.analytics.track("event", { key: "value" });
    return {};
  },
});

// Dynamic entries are allowed in block uses arrays. They are resolved at
// runtime, so only static entries contribute to ctx.cap's compile-time shape.
handler({
  name: "cap-dynamic",
  uses: [analyticsCapability, dynamicMemory] as const,
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, ctx) => {
    ctx.cap.analytics.track("event", { key: "value" });
    return {};
  },
});

// Handler without uses — ctx.cap should be empty
handler({
  name: "no-cap-handler",
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (_input, _ctx) => {
    // _ctx.cap should be {} — no properties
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

/**
 * The tools fence (FIX-1393).
 *
 * A generator's declared `tools:` is a hard access boundary, not a hint: when
 * a block declares the slot, mixin-contributed CATALOG tools (static
 * `uses` and dynamic `uses` alike) are dropped rather than unioned onto it. A
 * block that declares `tools: []` reaches the model with no catalog tools at
 * all, whatever mixins are attached.
 *
 * Declaring nothing is not declaring empty: a block with no `tools:` slot has
 * stated no fence, so mixin tools still flow to it — that is how every
 * tool-bearing mixin works today.
 *
 * The one carve-out is `controlTools`. A framework control is not a grant from
 * the app's catalog — the block composing the mixin is what put it there,
 * and it is typically built inside the mixin and never exported, so no
 * `tools:` list could name it back in. Fencing those would leave a worker
 * advertising a tool in its prompt that it cannot call. See
 * `PresetDef.controlTools`.
 *
 * Each test observes the tool list the MODEL actually receives, not an
 * intermediate resolver result, because the fence's whole claim is about what
 * the model can call.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineMixin, defineFlow, generator, handler } from "../src";
import type { MixinRef } from "../src";
import { createMockContext, runForTest } from "./helpers";

const declaredTool = handler({
  name: "declaredTool",
  inputSchema: z.object({}),
  outputSchema: z.object({}),
  execute: async () => ({}),
});

const mixinTool = handler({
  name: "mixinTool",
  inputSchema: z.object({}),
  outputSchema: z.object({}),
  execute: async () => ({}),
});

/**
 * A mixin whose tool is ON by default — the shape that produced every
 * encounter on this line (memory's `recall`, the skills catalog). Tools reach a block through presets, never a top-level `tools`
 * field, so a default-active preset is what "attaching the mixin hands
 * the model a tool" actually looks like.
 */
const toolBearingMixin = defineMixin({
  name: "tool-bearing",
  presets: { withTools: { tools: [mixinTool] }, default: ["withTools"] },
});

const controlTool = handler({
  name: "controlTool",
  inputSchema: z.object({}),
  outputSchema: z.object({}),
  execute: async () => ({}),
});

/**
 * A mixin contributing a fence-exempt CONTROL — the shape of the skills
 * loader and the delegation board. The block asked for this by composing the
 * mixin, and the tool is built inside it, so there is no catalog key a
 * `tools:` list could use to let it back in.
 */
const controlBearingMixin = defineMixin({
  name: "control-bearing",
  presets: { withControls: { controlTools: [controlTool] }, default: ["withControls"] },
});

/**
 * Both kinds from one mixin — what `createSkillsLibrary` actually does:
 * it registers the app catalog (fenceable) AND its own loader (a control).
 * A mixin-level exemption would wrongly free the catalog half too.
 */
const mixedMixin = defineMixin({
  name: "mixed",
  presets: {
    both: { tools: [mixinTool], controlTools: [controlTool] },
    default: ["both"],
  },
});

/** Builds a ctx whose model records the tool names it was offered. */
function recordingCtx(seen: { names: string[] }) {
  return createMockContext({
    resolveModel: () => ({
      modelId: "m",
      async generate(options: any) {
        seen.names = (options.tools ?? []).map((t: any) => t.name);
        return { structuredOutput: { ok: true } };
      },
    }),
  });
}

const genDefaults = {
  model: "m",
  prompt: "p",
  outputSchema: z.object({ ok: z.boolean() }),
} as const;

describe("declared `tools:` fences mixin tools", () => {
  it("`tools: []` + a static tool-bearing mixin reaches the model with zero tools", async () => {
    const block = generator({
      name: "empty-fence-static",
      ...genDefaults,
      tools: [],
      uses: [toolBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual([]);
  });

  it("`tools: []` + a DYNAMIC tool-bearing mixin reaches the model with zero tools", async () => {
    const block = generator({
      name: "empty-fence-dynamic",
      ...genDefaults,
      tools: [],
      uses: [(): MixinRef[] => [toolBearingMixin]],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual([]);
  });

  it("a narrow `tools:` list drops a mixin tool outside it", async () => {
    const block = generator({
      name: "narrow-fence",
      ...genDefaults,
      tools: [declaredTool],
      uses: [toolBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["declaredTool"]);
  });

  it("a `tools:` FUNCTION fences mixin tools the same way as an array", async () => {
    // The declaration can be resolver-driven; the fence is the resolved list,
    // recomputed per invocation, not the literal array.
    const block = generator({
      name: "fn-fence",
      ...genDefaults,
      tools: () => [declaredTool],
      uses: [toolBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["declaredTool"]);
  });

  it("a mixin tool the block NAMES survives the fence", async () => {
    // Naming it is what keeps it: the declared list is resolved on its own, so
    // the tool arrives through the declaration rather than through the
    // mixin. Nothing is intersected — the mixin's copy is simply not
    // added a second time.
    const block = generator({
      name: "named-cap-tool",
      ...genDefaults,
      tools: [mixinTool],
      uses: [toolBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["mixinTool"]);
  });

  it("`tools: []` does NOT hold back a mixin's control tool", async () => {
    // The carve-out. A worker that switched the skills loader on keeps that
    // surface even behind the tightest possible fence — it asked for it by
    // composing the mixin.
    const block = generator({
      name: "empty-fence-control",
      ...genDefaults,
      tools: [],
      uses: [controlBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["controlTool"]);
  });

  it("a DYNAMIC mixin's control tool also survives `tools: []`", async () => {
    // Controls are collected on the same dynamic traversal as catalog tools,
    // so raising the fence must not skip the walk that finds them.
    const block = generator({
      name: "dynamic-control",
      ...genDefaults,
      tools: [],
      uses: [(): MixinRef[] => [controlBearingMixin]],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["controlTool"]);
  });

  it("one mixin's catalog half is fenced while its control half is not", async () => {
    // The case that rules out a mixin-level exemption. `mixedMixin` grants
    // `mixinTool` from the catalog and contributes `controlTool` as a control;
    // a declared fence must cut exactly one of them.
    const block = generator({
      name: "mixed-cap",
      ...genDefaults,
      tools: [declaredTool],
      uses: [mixedMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names.sort()).toEqual(["controlTool", "declaredTool"]);
  });

  it("a block that declares NO `tools:` still receives mixin tools", async () => {
    // Undeclared is not declared-empty. Nothing was fenced, so nothing is cut;
    // this is the path every tool-bearing mixin relies on.
    const block = generator({
      name: "no-declaration",
      ...genDefaults,
      uses: [toolBearingMixin],
    });

    const seen = { names: [] as string[] };
    await runForTest(block, {}, recordingCtx(seen));
    expect(seen.names).toEqual(["mixinTool"]);
  });
});

describe("a flow's tool defaults keep the authored tools slot", () => {
  it("a tools function still runs after the flow rebuilds the generator for its defaults", async () => {
    // The rebuild for flow-level tool defaults must hand back the authored
    // slot; the walked list (authored array plus mixin tools given as
    // arrays) replacing a tools function would drop what the function returns.
    const block = generator({
      name: "authored-resolver",
      ...genDefaults,
      tools: async () => [declaredTool],
      uses: [controlBearingMixin],
    });
    const flow = defineFlow({
      kind: "tools-defaults-keep-authored",
      actions: { run: { inputSchema: z.object({}), block } },
      tools: { defaults: { timeoutMs: 1000 } },
    } as never);

    const seen = { names: [] as string[] };
    await runForTest(flow().actions.run.block as typeof block, {}, recordingCtx(seen));
    expect(seen.names.sort()).toEqual(["controlTool", "declaredTool"]);
  });
});

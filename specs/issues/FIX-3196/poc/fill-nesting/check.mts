/**
 * The experiment: where do a hook's fills sit in the trace today, and does the
 * child runner nest a fill under a block that calls it, once per call, and
 * mark a failed fill as failed there, so the DevTool needs no change? It does
 * not test `hook()`, which is not built yet.
 *
 * **Retained evidence, not a goal check and not production code.** FIX-3196's
 * guard 2 says every fill call is a child block, nested in the DevTool and the
 * trace the way a sequencer's steps are, and the owner's D2 amendment says a
 * failed fill's own node shows as failed there. The DevTool nests a node under the block
 * named by its items' `provenance.parentBlockInstanceId`, and marks it failed
 * when its `block_trace` item's `status` is `"failed"`
 * (`devtool/src/react/lib/trace-tree.ts`). This runs a real `createFlowState`
 * host and reads those fields off the stored items.
 *
 * Five requests:
 *   - `go`: three placements in one sequencer.
 *     - `seq-hook`: a sequencer's `.hook(h)` step (today's form);
 *     - `raiser`: a handler's `ctx.hook(h, value)` (today's form);
 *     - `as-block`: a handler that stands in for `h.block`, placed with
 *       `.tap()`, calling the same fill twice through the substrate's child
 *       runner (`executeChildBlock`), at `fill[<name>][<n>]` under itself,
 *       where `n` counts earlier calls of that fill name.
 *   - `fails`: a stand-in with one fill, which throws. One fill: the failure
 *     is logged, then fails the hook block.
 *   - `recovers`: the same stand-in, recovered with `.rescue()` on the block,
 *     then a step after it.
 *   - `two-fills`: a stand-in with two fills, the first of which throws.
 *     Several fills: the failure is logged once, the next fill runs, and the
 *     hook block succeeds.
 *   - `zero-fills`: a stand-in for the default block of a hook with an
 *     `outputSchema` that resolves no fills. It returns `outputSchema.parse({})`,
 *     and the next step reads it. `strict-schema-cannot-default` records that a
 *     schema with a required field and no default can't parse `{}`, the case
 *     the flow refuses at build.
 * The path, the count, the per-count failure rule and the warn are written
 * here by hand: they are the new code `hook()` and the default block must own.
 * The warn goes to `console.warn`, where the request's default logger writes
 * it; `two-fills-one-warn` checks the stand-in, not framework code.
 *
 * Run:
 *   pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3196/poc/fill-nesting/check.mts
 * Control (must FAIL `as-block-nests`, `same-fill-twice`, `failed-fill-shows`,
 * `recovered-fill-shows`, `two-fills-failed-node-shows` and
 * `two-fills-next-runs-block-succeeds`, and only those):
 *   POC_CONTROL=raw — each stand-in calls its fills' bodies directly
 *   (`asRuntime(fill).run`), the BP-011 bypass, instead of through the child
 *   runner. The fills run (and still throw), but no trace node exists for them.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, defineHook, handler, sequencer, type BlockDefinition } from "@flow-state-dev/core";
import { asRuntime, type BlockContext, type FlowInstance } from "@flow-state-dev/core/types";
import { executeChildBlock } from "@flow-state-dev/core/internal";
import { extendBlockPath } from "@flow-state-dev/contracts/block-instance-id";
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";

const control = process.env.POC_CONTROL;
const h = defineHook({ name: "midway", inputSchema: z.any() });
const fill = (name: string) => handler({ name, inputSchema: z.any(), execute: () => null });
/** The message the default block writes for a failed fill: today's "report" wording. */
const REPORTED = "[flow-state] a hook fill failed and was rescued";
const thrower = handler({
  name: "fill-that-throws",
  inputSchema: z.any(),
  execute: () => {
    throw new Error("fill-that-throws threw");
  }
});

/**
 * Run `fills` as children of the calling block, as `hook()` would:
 * `fill[<name>][<n>]`. A failed fill is logged once, naming the point, the fill
 * and the placing block. Then the default block's rule: with several fills
 * the next one runs; with one, the failure fails the block.
 */
async function runFills(fills: BlockDefinition<any, any>[], input: unknown, ctx: BlockContext, placedBy = ""): Promise<void> {
  const base = (ctx as { _blockIdentity?: { blockPath: string } })._blockIdentity?.blockPath ?? "";
  // `n` counts earlier calls of this fill name in this run: the rule `hook()` must own.
  const calls = new Map<string, number>();
  for (const one of fills) {
    const n = calls.get(one.name) ?? 0;
    calls.set(one.name, n + 1);
    try {
      if (control === "raw") {
        // Around the substrate: the fill runs, and the trace never hears of it.
        await asRuntime(one).run(input, ctx);
      } else {
        await executeChildBlock(one, input, ctx, extendBlockPath(base, `fill[${one.name}][${n}]`));
      }
    } catch (error) {
      console.warn(REPORTED, { requestId: ctx.request.identity.id, point: h.name, fill: one.name, raisedBy: placedBy, error: String(error) });
      if (fills.length === 1) throw error;
    }
  }
}

const raiser = handler({
  name: "raiser",
  inputSchema: z.any(),
  declares: [h],
  hooks: { midway: [fill("fill-of-raiser")] },
  execute: async (_input, ctx) => {
    await ctx.hook(h, { at: "raiser" });
    return { ok: true };
  }
} as never);

// The same fill, called twice: the take-style placement calls a fill once per task.
const twiceFill = fill("fill-of-as-block");
const asBlock = handler({
  name: "as-block",
  inputSchema: z.any(),
  execute: async (input, ctx) => {
    await runFills([twiceFill, twiceFill], input, ctx);
  }
});

/** A stand-in hook block whose one fill throws. */
const asFailing = handler({
  name: "as-failing",
  inputSchema: z.any(),
  execute: async (input, ctx) => {
    // One fill: logged, then rethrown, so the failure fails the block.
    await runFills([thrower], input, ctx, "seq-fails");
  }
});

const okFill = fill("fill-after-the-throw");
/**
 * A stand-in hook block with two fills, the first of which throws. The rule
 * under test is the default block's, with several fills: log the failed fill
 * once and run the next.
 */
const asTwo = handler({
  name: "as-two-fills",
  inputSchema: z.any(),
  execute: async (input, ctx) => {
    await runFills([thrower, okFill], input, ctx, "seq-two-fills");
  }
});

/**
 * A hook with an `outputSchema`, placed with the default block, that resolves
 * no fills: the owner's rule is that it returns `outputSchema.parse({})`, the
 * schema's empty value with its defaults applied.
 */
// Today's `defineHook` keeps no `outputSchema` (it is D3's new field), so the
// stand-in holds the schema the hook would carry.
const answering = {
  name: "answering",
  outputSchema: z.object({ allow: z.boolean().default(true), notes: z.array(z.string()).default([]) })
};
const zeroFills: BlockDefinition<any, any>[] = [];
const asZero = handler({
  name: "as-zero-fills",
  inputSchema: z.any(),
  outputSchema: z.any(),
  execute: async (input, ctx) => {
    await runFills(zeroFills, input, ctx, "seq-zero-fills");
    // No fill answered: the schema's empty value, defaults applied (the owner's rule).
    return answering.outputSchema.parse({});
  }
});
/** What the next step was handed. */
let readerGot: unknown;
const reader = handler({
  name: "reads-the-answer",
  inputSchema: z.any(),
  execute: (input) => {
    readerGot = input;
    return null;
  }
});
/** A schema that cannot parse `{}`: a required field with no default. */
const strict = z.object({ allow: z.boolean() });

const recovered = handler({ name: "recovered", inputSchema: z.any(), execute: () => null });
const after = handler({ name: "after-recovery", inputSchema: z.any(), execute: () => null });

function flow(): FlowInstance {
  const go = sequencer({ name: "seq-hook", inputSchema: z.any(), hooks: { midway: [fill("fill-of-seq-hook")] } })
    .step(raiser)
    .hook(h)
    .tap(asBlock);
  const fails = sequencer({ name: "seq-fails", inputSchema: z.any() }).tap(asFailing);
  const zero = sequencer({ name: "seq-zero-fills", inputSchema: z.any() }).step(asZero).step(reader);
  const twoFills = sequencer({ name: "seq-two-fills", inputSchema: z.any() }).tap(asTwo);
  const recovers = sequencer({ name: "seq-recovers", inputSchema: z.any() })
    .tap(asFailing.rescue([{ block: recovered }]))
    .tap(after);
  return defineFlow({
    kind: "fill-nesting",
    actions: {
      go: { inputSchema: z.any(), block: go },
      fails: { inputSchema: z.any(), block: fails },
      "two-fills": { inputSchema: z.any(), block: twoFills },
      "zero-fills": { inputSchema: z.any(), block: zero },
      recovers: { inputSchema: z.any(), block: recovers }
    }
  } as never)() as FlowInstance;
}

type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };
type Node = Prov & { status?: string };
type Item = { type: string; status?: string; provenance?: Prov };

const scratch = mkdtempSync(join(tmpdir(), "fix-3196-"));
const state = createFlowState({
  flows: [flow()],
  stores: { default: { primary: sqliteStores({ filename: join(scratch, "poc.db") }) } }
} as never);
const stores = (await state.getRuntime()).stores;
const router = (await state.getRouter()) as unknown as {
  POST(request: Request, context: { params: { path: string[] } }): Promise<Response>;
};

/** Dispatch `action`, wait for its record to end, and read its trace nodes off the stored items. */
async function run(action: string): Promise<{ id: string; status?: string; nodes: Node[] }> {
  const session = `s_${randomBytes(3).toString("hex")}`;
  const response = await router.POST(
    new Request(`http://poc/api/flows/fill-nesting/${session}/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "u_poc", input: {} })
    }),
    { params: { path: ["fill-nesting", session, "actions", action] } }
  );
  const id = ((await response.json()) as { request?: { id: string } }).request?.id ?? "";
  let record = await stores.request.get(id);
  for (let tries = 0; tries < 100 && record?.status !== "completed" && record?.status !== "failed"; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    record = await stores.request.get(id);
  }
  // As the DevTool reads them: a node per instance id, its status from its block_trace item.
  const nodes = new Map<string, Node>();
  for (const item of (record?.items ?? []) as Item[]) {
    const prov = item.provenance;
    if (prov === undefined) continue;
    const node = nodes.get(prov.blockInstanceId) ?? { ...prov };
    nodes.set(prov.blockInstanceId, node);
    if (item.type === "block_trace" && (item.status === "completed" || item.status === "failed")) node.status = item.status;
    if (item.type === "error") node.status = "failed";
  }
  return { id, status: record?.status, nodes: [...nodes.values()] };
}

const pathOf = (node: Node) => node.blockInstanceId.split(":")[1] ?? "";
const named = (nodes: Node[], name: string) => nodes.filter((node) => node.blockName === name);
const parentOf = (nodes: Node[], node: Node | undefined) =>
  node === undefined
    ? "(no trace node)"
    : node.parentBlockInstanceId === undefined
      ? "(top level)"
      : (nodes.find((other) => other.blockInstanceId === node.parentBlockInstanceId)?.blockName ?? "(no parent node)");
const show = (action: string, result: { status?: string; nodes: Node[] }) => {
  console.log(`${action}: request ended ${result.status}`);
  for (const node of result.nodes) {
    console.log(`  ${node.blockName.padEnd(18)} ${(node.status ?? "-").padEnd(9)} path ${pathOf(node).padEnd(44)} parent ${parentOf(result.nodes, node)}`);
  }
};

// Every warn the stand-ins write, as the request's default logger would write it.
const warns: Array<Record<string, unknown>> = [];
const consoleWarn = console.warn;
console.warn = (message: unknown, context?: unknown) => {
  if (message === REPORTED) warns.push((context ?? {}) as Record<string, unknown>);
  else consoleWarn(message, context);
};

const go = await run("go");
const fails = await run("fails");
const recovers = await run("recovers");
const two = await run("two-fills");
const zero = await run("zero-fills");
show("go", go);
show("fails", fails);
show("recovers", recovers);
show("two-fills", two);
show("zero-fills", zero);
console.log(`zero-fills: the next step got ${JSON.stringify(readerGot)}`);
console.log(`two-fills: warns ${JSON.stringify(warns.filter((warn) => warn.requestId === two.id))}`);

const asBlockNode = named(go.nodes, "as-block")[0];
const twice = named(go.nodes, "fill-of-as-block");
const twicePaths = twice.map(pathOf).sort();
const wantPaths = [0, 1].map((n) => `${asBlockNode === undefined ? "?" : pathOf(asBlockNode)}/fill[fill-of-as-block][${n}]`);

/** The throwing fill's node: failed, under the stand-in, at its name-keyed path. */
const failedFill = (result: { nodes: Node[] }) => {
  const fill = named(result.nodes, "fill-that-throws")[0];
  const hookBlock = named(result.nodes, "as-failing")[0];
  return {
    ok: fill?.status === "failed" && hookBlock !== undefined && fill.parentBlockInstanceId === hookBlock.blockInstanceId && pathOf(fill) === `${pathOf(hookBlock)}/fill[fill-that-throws][0]`,
    detail: `fill ${fill === undefined ? "(no trace node)" : `${fill.status} at ${pathOf(fill)} under ${parentOf(result.nodes, fill)}`}; hook block ${hookBlock?.status ?? "(no node)"}`
  };
};
const failing = failedFill(fails);
const rescued = failedFill(recovers);
const afterNode = named(recovers.nodes, "after-recovery")[0];

const twoThrower = named(two.nodes, "fill-that-throws")[0];
const twoHook = named(two.nodes, "as-two-fills")[0];
const twoNext = named(two.nodes, "fill-after-the-throw")[0];
const twoWarns = warns.filter((warn) => warn.requestId === two.id);

const checks: Array<[string, boolean, string]> = [
  ["seq-hook-fill-under-sequencer", parentOf(go.nodes, named(go.nodes, "fill-of-seq-hook")[0]) === "seq-hook", parentOf(go.nodes, named(go.nodes, "fill-of-seq-hook")[0])],
  ["no-node-for-the-point", !go.nodes.some((node) => node.blockName.startsWith("hook:")), "a hook step has no trace node of its own"],
  ["raiser-fill-under-handler", parentOf(go.nodes, named(go.nodes, "fill-of-raiser")[0]) === "raiser", parentOf(go.nodes, named(go.nodes, "fill-of-raiser")[0])],
  ["as-block-nests", parentOf(go.nodes, twice[0]) === "as-block", parentOf(go.nodes, twice[0])],
  [
    "same-fill-twice",
    twice.length === 2 &&
      twice.every((node) => node.parentBlockInstanceId === asBlockNode?.blockInstanceId) &&
      JSON.stringify(twicePaths) === JSON.stringify(wantPaths),
    `${twice.length} node(s) at ${JSON.stringify(twicePaths)}; want ${JSON.stringify(wantPaths)}, both under as-block`
  ],
  ["failed-fill-shows", failing.ok, failing.detail],
  [
    "failure-fails-the-block",
    named(fails.nodes, "as-failing")[0]?.status === "failed" && fails.status === "failed",
    `hook block ${named(fails.nodes, "as-failing")[0]?.status ?? "(no node)"}, request ${fails.status}`
  ],
  ["recovered-fill-shows", rescued.ok, rescued.detail],
  [
    "step-recovered",
    recovers.status === "completed" && afterNode?.status === "completed" && named(recovers.nodes, "recovered")[0] !== undefined,
    `request ${recovers.status}; rescue handler ${named(recovers.nodes, "recovered")[0] ? "ran" : "did not run"}; after-recovery ${afterNode?.status ?? "(no node)"}`
  ],
  [
    "zero-fills-returns-defaults",
    zero.status === "completed" && JSON.stringify(readerGot) === JSON.stringify({ allow: true, notes: [] }),
    `request ${zero.status}; the next step got ${JSON.stringify(readerGot)}; want {"allow":true,"notes":[]}`
  ],
  [
    "strict-schema-cannot-default",
    !strict.safeParse({}).success && answering.outputSchema.safeParse({}).success,
    `strict parses {}: ${strict.safeParse({}).success}; defaulted parses {}: ${answering.outputSchema.safeParse({}).success}`
  ],
  [
    "two-fills-failed-node-shows",
    twoThrower?.status === "failed" && twoThrower.parentBlockInstanceId === twoHook?.blockInstanceId,
    `failing fill ${twoThrower === undefined ? "(no trace node)" : `${twoThrower.status} under ${parentOf(two.nodes, twoThrower)}`}`
  ],
  [
    "two-fills-next-runs-block-succeeds",
    twoNext?.status === "completed" && twoNext.parentBlockInstanceId === twoHook?.blockInstanceId && twoHook?.status === "completed" && two.status === "completed",
    `next fill ${twoNext?.status ?? "(no node)"}; hook block ${twoHook?.status ?? "(no node)"}; request ${two.status}`
  ],
  [
    "two-fills-one-warn",
    twoWarns.length === 1 && twoWarns[0]!.fill === "fill-that-throws" && twoWarns[0]!.point === "midway" && twoWarns[0]!.raisedBy === "seq-two-fills",
    `${twoWarns.length} warn(s): ${JSON.stringify(twoWarns)}`
  ]
];
let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name} · ${detail}`);
  if (!ok) failed += 1;
}
console.warn = consoleWarn;
await state.dispose();
process.exit(failed === 0 ? 0 : 1);

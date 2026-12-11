/**
 * The experiment: where do a hook's fills sit in the trace today, and does the
 * child runner nest a fill under a block that calls it, once per call, so the
 * DevTool needs no change? It does not test `hook()`, which is not built yet.
 *
 * **Retained evidence, not a goal check and not production code.** FIX-3196's
 * guard 2 says every fill call is a child block, nested in the DevTool and the
 * trace the way a sequencer's steps are. The DevTool nests a node under the
 * block named by its items' `provenance.parentBlockInstanceId`
 * (`devtool/src/react/lib/trace-tree.ts`). This runs a real `createFlowState`
 * host and reads that field off the stored items.
 *
 * Three placements, one flow:
 *   - `seq-hook`: a sequencer's `.hook(h)` step (today's form);
 *   - `raiser`: a handler's `ctx.hook(h, value)` (today's form);
 *   - `as-block`: a handler that stands in for `h.block`, placed with `.tap()`,
 *     calling the same fill twice through the substrate's child runner
 *     (`executeChildBlock`), at `fill[<name>][<n>]` under itself, where `n`
 *     counts earlier calls of that fill name. The path and the count are
 *     written here by hand: they are the new code `hook()` must own.
 *
 * Run:
 *   pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3196/poc/fill-nesting/check.mts
 * Control (must FAIL `as-block-nests` and `same-fill-twice`, and only those):
 *   POC_CONTROL=raw — the stand-in calls its fill's body directly
 *   (`asRuntime(fill).run`), the BP-011 bypass, instead of through the child
 *   runner. The fill still runs, but no trace node exists for it.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, defineHook, handler, sequencer } from "@flow-state-dev/core";
import { asRuntime, type FlowInstance } from "@flow-state-dev/core/types";
import { executeChildBlock } from "@flow-state-dev/core/internal";
import { extendBlockPath } from "@flow-state-dev/contracts/block-instance-id";
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";

const control = process.env.POC_CONTROL;
const h = defineHook({ name: "midway", inputSchema: z.any() });
const fill = (name: string) => handler({ name, inputSchema: z.any(), execute: () => null });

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

const theFill = fill("fill-of-as-block");
const asBlock = handler({
  name: "as-block",
  inputSchema: z.any(),
  execute: async (input, ctx) => {
    const base = (ctx as { _blockIdentity?: { blockPath: string } })._blockIdentity?.blockPath ?? "";
    // The same fill, called twice: the take-style placement calls a fill once per task.
    // `n` counts earlier calls of this fill name in this run: the rule `hook()` must own.
    const calls = new Map<string, number>();
    for (let call = 0; call < 2; call += 1) {
      const n = calls.get(theFill.name) ?? 0;
      calls.set(theFill.name, n + 1);
      const path = extendBlockPath(base, `fill[${theFill.name}][${n}]`);
      if (control === "raw") {
        // Around the substrate: the fill runs, and the trace never hears of it.
        await asRuntime(theFill).run(input, ctx);
      } else {
        await executeChildBlock(theFill, input, ctx, path);
      }
    }
  }
});

function flow(): FlowInstance {
  const seq = sequencer({ name: "seq-hook", inputSchema: z.any(), hooks: { midway: [fill("fill-of-seq-hook")] } })
    .step(raiser)
    .hook(h)
    .tap(asBlock);
  return defineFlow({ kind: "fill-nesting", actions: { go: { inputSchema: z.any(), block: seq } } } as never)() as FlowInstance;
}

const scratch = mkdtempSync(join(tmpdir(), "fix-3196-"));
const state = createFlowState({
  flows: [flow()],
  stores: { default: { primary: sqliteStores({ filename: join(scratch, "poc.db") }) } }
} as never);
const stores = (await state.getRuntime()).stores;
const router = (await state.getRouter()) as unknown as {
  POST(request: Request, context: { params: { path: string[] } }): Promise<Response>;
};
const session = `s_${randomBytes(3).toString("hex")}`;
const response = await router.POST(
  new Request(`http://poc/api/flows/fill-nesting/${session}/actions/go`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId: "u_poc", input: {} })
  }),
  { params: { path: ["fill-nesting", session, "actions", "go"] } }
);
const id = ((await response.json()) as { request?: { id: string } }).request?.id ?? "";
let record = await stores.request.get(id);
for (let tries = 0; tries < 100 && record?.status !== "completed" && record?.status !== "failed"; tries += 1) {
  await new Promise((resolve) => setTimeout(resolve, 50));
  record = await stores.request.get(id);
}

type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };
const blocks = new Map<string, Prov>();
for (const item of (record?.items ?? []) as Array<{ provenance?: Prov }>) {
  const prov = item.provenance;
  if (prov !== undefined && !blocks.has(prov.blockInstanceId)) blocks.set(prov.blockInstanceId, prov);
}
const pathOf = (prov: Prov) => prov.blockInstanceId.split(":")[1] ?? "";
const asBlockNode = [...blocks.values()].find((prov) => prov.blockName === "as-block");
const twice = [...blocks.values()].filter((prov) => prov.blockName === "fill-of-as-block");
const twicePaths = twice.map(pathOf).sort();
const wantPaths = [0, 1].map((n) => `${asBlockNode === undefined ? "?" : pathOf(asBlockNode)}/fill[fill-of-as-block][${n}]`);
const byName = (name: string) => [...blocks.values()].find((prov) => prov.blockName === name);
const parentName = (name: string) => {
  const node = byName(name);
  if (node === undefined) return "(no trace node)";
  const parent = node.parentBlockInstanceId;
  return parent === undefined ? "(top level)" : (blocks.get(parent)?.blockName ?? `(no node: ${parent})`);
};

console.log(`request ${id} ended ${record?.status}`);
for (const prov of blocks.values()) {
  console.log(`  ${prov.blockName.padEnd(18)} path ${prov.blockInstanceId.split(":")[1]?.padEnd(44)} parent ${parentName(prov.blockName)}`);
}

const checks: Array<[string, boolean, string]> = [
  ["seq-hook-fill-under-sequencer", parentName("fill-of-seq-hook") === "seq-hook", parentName("fill-of-seq-hook")],
  ["no-node-for-the-point", ![...blocks.values()].some((prov) => prov.blockName.startsWith("hook:")), "a hook step has no trace node of its own"],
  ["raiser-fill-under-handler", parentName("fill-of-raiser") === "raiser", parentName("fill-of-raiser")],
  ["as-block-nests", parentName("fill-of-as-block") === "as-block", parentName("fill-of-as-block")],
  [
    "same-fill-twice",
    twice.length === 2 &&
      twice.every((prov) => prov.parentBlockInstanceId === asBlockNode?.blockInstanceId) &&
      JSON.stringify(twicePaths) === JSON.stringify(wantPaths),
    `${twice.length} node(s) at ${JSON.stringify(twicePaths)}; want ${JSON.stringify(wantPaths)}, both under as-block`
  ]
];
let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name} · ${detail}`);
  if (!ok) failed += 1;
}
await state.dispose();
process.exit(failed === 0 ? 0 : 1);

/**
 * The experiment: can the author of a fill make it run only sometimes TODAY,
 * with no `when`, without stopping the other fills of the same placement?
 *
 * **Retained evidence, not a goal check and not production code.** FIX-3147's
 * case for `when` is that the condition belongs to the filler, who can't edit
 * the placer's sequencer. This tests the existing answer: the filler wraps its
 * fill in a sequencer with `.tapIf(condition, fill)`. It runs a real
 * `createFlowState` host on today's `h.block` and reads the trace the way the
 * DevTool does (`provenance` and `block_trace` status).
 *
 * One flow. The `turn` sequencer places `answered.block`. Two fills:
 *   - `always`: in the placer's own `hooks` config;
 *   - `capture`: reaches the placement from a capability preset in `uses`
 *     (the filler is not the placer), wrapped in `capture-when-ask`, a
 *     sequencer whose one step is `.tapIf(value starts with "ask:", capture)`.
 * Two requests: `ask` (value "ask:hi") and `tell` (value "tell:hi").
 *
 * Run:
 *   pnpm tsx --tsconfig tsconfig.base.json specs/issues/FIX-3147/poc/wrapped-fill/check.mts
 * Control (must FAIL `tell-other-fill-runs`, and only that):
 *   POC_CONTROL=placer — the condition moves to the placer,
 *   `.tapIf(cond, answered.block)`, and `capture` is unwrapped. The placer can
 *   only gate the whole placement, so on `tell` the other fill stops too.
 */
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineCapability, defineFlow, defineHook, handler, sequencer } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";

const control = process.env.POC_CONTROL;
const answered = defineHook({ name: "answered", inputSchema: z.string() });
const isAsk = (value: string) => value.startsWith("ask:");

const always = handler({ name: "always", inputSchema: z.string(), execute: () => null });
const capture = handler({ name: "capture", inputSchema: z.string(), execute: () => null });
// The filler's own condition, written where the fill is written.
const wrapped = sequencer({ name: "capture-when-ask", inputSchema: z.string() }).tapIf((value: string) => isAsk(value), capture);

const perspective = defineCapability({
  name: "perspective",
  presets: { capture: { hooks: { answered: [control === "placer" ? capture : wrapped] } }, default: ["capture"] }
});

function flow(): FlowInstance {
  const answer = handler({ name: "answer", inputSchema: z.object({ text: z.string() }), outputSchema: z.string(), execute: (input) => input.text });
  const placed = sequencer({ name: "turn", inputSchema: z.object({ text: z.string() }), uses: [perspective], hooks: { answered: [always] } }).step(answer);
  const turn = control === "placer" ? placed.tapIf((value: string) => isAsk(value), answered.block) : placed.tap(answered.block);
  return defineFlow({
    kind: "wrapped-fill",
    actions: { ask: { inputSchema: z.any(), block: turn }, tell: { inputSchema: z.any(), block: turn } }
  } as never)() as FlowInstance;
}

type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };
type Node = Prov & { status?: string };
type Item = { type: string; status?: string; provenance?: Prov };

const scratch = mkdtempSync(join(tmpdir(), "fix-3147-"));
const state = createFlowState({
  flows: [flow()],
  stores: { default: { primary: sqliteStores({ filename: join(scratch, "poc.db") }) } }
} as never);
const stores = (await state.getRuntime()).stores;
const router = (await state.getRouter()) as unknown as {
  POST(request: Request, context: { params: { path: string[] } }): Promise<Response>;
};

async function run(action: string, text: string): Promise<{ status?: string; nodes: Node[] }> {
  const session = `s_${randomBytes(3).toString("hex")}`;
  const response = await router.POST(
    new Request(`http://poc/api/flows/wrapped-fill/${session}/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "u_poc", input: { text } })
    }),
    { params: { path: ["wrapped-fill", session, "actions", action] } }
  );
  const id = ((await response.json()) as { request?: { id: string } }).request?.id ?? "";
  let record = await stores.request.get(id);
  for (let tries = 0; tries < 100 && record?.status !== "completed" && record?.status !== "failed"; tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    record = await stores.request.get(id);
  }
  const nodes = new Map<string, Node>();
  for (const item of (record?.items ?? []) as Item[]) {
    const prov = item.provenance;
    if (prov === undefined) continue;
    const node = nodes.get(prov.blockInstanceId) ?? { ...prov };
    nodes.set(prov.blockInstanceId, node);
    if (item.type === "block_trace" && (item.status === "completed" || item.status === "failed")) node.status = item.status;
    if (item.type === "error") node.status = "failed";
  }
  return { status: record?.status, nodes: [...nodes.values()] };
}

const pathOf = (node: Node) => node.blockInstanceId.split(":")[1] ?? "";
const named = (nodes: Node[], name: string) => nodes.find((node) => node.blockName === name);
const parentOf = (nodes: Node[], node: Node | undefined) =>
  node === undefined
    ? "(no trace node)"
    : node.parentBlockInstanceId === undefined
      ? "(top level)"
      : (nodes.find((other) => other.blockInstanceId === node.parentBlockInstanceId)?.blockName ?? "(no parent node)");
const show = (action: string, result: { status?: string; nodes: Node[] }) => {
  console.log(`${action}: request ended ${result.status}`);
  for (const node of result.nodes) {
    console.log(`  ${node.blockName.padEnd(18)} ${(node.status ?? "-").padEnd(9)} path ${pathOf(node).padEnd(52)} parent ${parentOf(result.nodes, node)}`);
  }
};

const ask = await run("ask", "ask:hi");
const tell = await run("tell", "tell:hi");
show("ask", ask);
show("tell", tell);

const describe = (nodes: Node[], name: string) => {
  const node = named(nodes, name);
  return node === undefined ? `${name}: no node` : `${name}: ${node.status} under ${parentOf(nodes, node)}`;
};
const checks: Array<[string, boolean, string]> = [
  ["ask-capture-runs", named(ask.nodes, "capture")?.status === "completed" && ask.status === "completed", describe(ask.nodes, "capture")],
  ["ask-other-fill-runs", named(ask.nodes, "always")?.status === "completed", describe(ask.nodes, "always")],
  ["tell-capture-skipped", named(tell.nodes, "capture") === undefined && tell.status === "completed", describe(tell.nodes, "capture")],
  ["tell-other-fill-runs", named(tell.nodes, "always")?.status === "completed", describe(tell.nodes, "always")],
  [
    "tell-skip-visible-as-empty-wrapper",
    control === "placer" || (named(tell.nodes, "capture-when-ask")?.status === "completed" && parentOf(tell.nodes, named(tell.nodes, "capture-when-ask")) === "answered"),
    control === "placer" ? "n/a under the control" : describe(tell.nodes, "capture-when-ask")
  ]
];
let failed = 0;
for (const [name, ok, detail] of checks) {
  console.log(`${ok ? "PASS" : "FAIL"} ${name} · ${detail}`);
  if (!ok) failed += 1;
}
await state.dispose();
process.exit(failed === 0 ? 0 : 1);

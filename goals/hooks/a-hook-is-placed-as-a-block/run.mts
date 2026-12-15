/**
 * Goal check — a hook is placed as a block, with the verbs any block uses, and
 * one placement can gate or transform with it, while every fill still runs as
 * a traced child that resumes by name.
 *
 * Real path, no mocking, no model, out of CI: a real `createFlowState` host on
 * SQLite, driven over its own router. Each check reads what the fills wrote
 * from inside their own runs and the stored trace items, never the resolver's
 * list. See goal.md for the contract.
 *
 * Run: pnpm tsx goals/hooks/a-hook-is-placed-as-a-block/run.mts
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, defineHook, handler, sequencer, type BlockDefinition, type HookSlotFill } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import { createFlowState, type StoreRegistry } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { waitForRequestStatus } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const USER = "u_hook_blocks_goal";
/** The message a hook block's failed fill writes on the request's logger. */
const FILL_FAILED = "[flow-state] a hook fill failed";

const stamp = randomBytes(3).toString("hex");
/** Fill names are drawn per run, so nothing below can be keyed on a literal. */
const named = (label: string) => `${label}-${stamp}`;
/** A pair in an order drawn per run: every check must hold for either. */
const order = <T,>(pair: [T, T]): [T, T] => (Math.random() < 0.5 ? pair : [pair[1], pair[0]]);

/** A proof a block wrote from inside its own run. */
type Proof = { by: string; requestId: string; saw?: unknown };
const proofs: Proof[] = [];
let stores: StoreRegistry | undefined;

/** A fill that writes its proof and answers `answer`. */
function proving(name: string, answer: unknown = null): BlockDefinition<any, any> {
  return handler({
    name,
    inputSchema: z.any(),
    execute: (input, ctx) => {
      proofs.push({ by: name, requestId: ctx.request.identity.id, saw: input });
      return answer;
    }
  });
}

/** A fill that writes its proof and throws. */
function throwing(name: string): BlockDefinition<any, any> {
  return handler({
    name,
    inputSchema: z.any(),
    execute: (_input, ctx) => {
      proofs.push({ by: name, requestId: ctx.request.identity.id });
      throw new Error(`${name} threw`);
    }
  });
}

const observed = defineHook({ name: `observed-${stamp}`, inputSchema: z.object({ v: z.string() }) });
const decided = defineHook({ name: `decided-${stamp}`, inputSchema: z.object({ v: z.string() }), outputSchema: z.object({ allow: z.boolean() }) });
const kitOnly = defineHook({ name: `kit-only-${stamp}`, inputSchema: z.object({ v: z.string() }) });
/** Raised with an error, by a placement that is a rescue handler. */
const failedPoint = defineHook({ name: `failed-${stamp}`, inputSchema: z.any() });

const fills = {
  tap: order([named("tap-1"), named("tap-2")]),
  side: order([named("side-1"), named("side-2")]),
  arm: named("arm"),
  rescue: named("rescue"),
  answer: named("answer"),
  vote: order([named("vote-1"), named("vote-2")]),
  wrong: named("wrong"),
  kit: named("kit"),
  fails: named("fails"),
  after: named("after-the-throw"),
  only: named("only-fill")
};

/** A step that writes what it was handed. */
const seen = (name: string) => proving(name);
const start = handler({ name: "start", inputSchema: z.any(), outputSchema: z.object({ v: z.string() }), execute: () => ({ v: stamp }) });

function flows(): FlowInstance[] {
  // a, c: observe-only, placed with .tap(), .sideChain(), in a branch arm and as a rescue handler.
  const boom = handler({
    name: "boom",
    inputSchema: z.any(),
    hooks: { [failedPoint.name]: [proving(fills.rescue)] },
    execute: () => {
      throw new Error("boom");
    }
  });
  const observe = sequencer({
    name: "observe",
    hooks: { [observed.name]: [...fills.tap.map((name) => proving(name))] }
  })
    .step(start)
    .tap(observed.block)
    .step(seen(named("after-tap")))
    .step(start)
    .step(sequencer({ name: "side-seq", hooks: { [observed.name]: fills.side.map((name) => proving(name)) } }).step(start).sideChain(observed.block).waitForSideChain())
    .step(sequencer({ name: "arm-seq", hooks: { [observed.name]: [proving(fills.arm)] } }).step(start).branch({ only: [(value) => value, () => true, observed.block] }))
    .tap(boom.rescue([{ block: failedPoint.block }]));

  // b: a hook whose fills answer.
  const gate = sequencer({ name: "gate", hooks: { [decided.name]: [proving(fills.answer, { allow: false })] } })
    .step(start)
    .step(decided.block)
    .step(seen(named("after-gate")));
  const both = decided.handler({
    name: "both",
    outputSchema: z.object({ allow: z.boolean(), votes: z.number() }),
    execute: async (input, _ctx, { fills: list, hook }) => {
      const answers = [];
      for (const fill of list) answers.push(await hook(fill, input));
      return { allow: answers.every((answer) => answer.allow), votes: answers.length };
    }
  });
  const combine = sequencer({
    name: "combine",
    hooks: { [decided.name]: [proving(fills.vote[0], { allow: true }), proving(fills.vote[1], { allow: false })] }
  })
    .step(start)
    .step(both)
    .step(seen(named("after-both")));
  const wrong = sequencer({ name: "wrong", hooks: { [decided.name]: [proving(fills.wrong, { allow: "yes" })] } }).step(start).step(decided.block);

  // d: a kit fill reaches a .handler() placement.
  const raise = kitOnly.handler({
    name: "raise",
    execute: async (input, _ctx, { fills: list, hook }) => {
      for (const fill of list) await hook(fill, input);
      return input;
    }
  });
  const kit = sequencer({ name: "kit" }).step(start).tap(raise);

  // f: failed fills.
  const several = sequencer({ name: "several", hooks: { [observed.name]: [throwing(fills.fails), proving(fills.after)] } }).step(start).tap(observed.block);
  const one = sequencer({ name: "one", hooks: { [observed.name]: [throwing(fills.only)] } }).step(start).tap(observed.block);
  const recovered = handler({ name: "recovered", inputSchema: z.any(), execute: () => ({ v: "recovered" }) });
  const recovers = sequencer({ name: "recovers", hooks: { [observed.name]: [throwing(fills.only)] } })
    .step(start)
    .tap(observed.block.rescue([{ block: recovered }]))
    .step(seen(named("after-recovery")));

  const kitFills: HookSlotFill[] = [{ hook: kitOnly, block: proving(fills.kit) }];
  const entry = (block: unknown) => ({ inputSchema: z.any(), block });
  return [
    defineFlow({
      kind: "hook-blocks-goal",
      session: { [SESSION_HOOK_FILLS]: kitFills },
      actions: {
        observe: entry(observe),
        gate: entry(gate),
        combine: entry(combine),
        wrong: entry(wrong),
        kit: entry(kit),
        several: entry(several),
        one: entry(one),
        recovers: entry(recovers)
      }
    } as never)() as FlowInstance
  ];
}

type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };
type Node = Prov & { status?: string };

await goal("hooks › a hook is placed as a block", { model: "n/a", issue: "FIX-3196" })
  .control("raw-fill", {
    patches: [
      {
        module: "packages/core/src/blocks/hook-block.ts",
        from: String.raw`output = await executeChildBlock\(fill, input\.data, ctx, extendBlockPath\(base, blockPathFill\(fill\.name, call\)\)\);`,
        to: "output = await (fill as any).run(input.data, ctx);"
      }
    ],
    mustFail: ["c:fill-nests"],
    alsoRed: ["f:failed-node"],
    legs: ["c", "f"]
  })
  .setup(async ({ scratch, defer }) => {
    const warnings: Array<Record<string, unknown>> = [];
    const warn = console.warn;
    // The request's logger is the runtime's default here, which writes a warn to the console.
    console.warn = (message: unknown, context?: unknown) => {
      if (message === FILL_FAILED) warnings.push((context ?? {}) as Record<string, unknown>);
      else warn(message, context);
    };
    defer(() => (console.warn = warn));
    const state = createFlowState({
      flows: flows(),
      stores: { default: { primary: sqliteStores({ filename: join(scratch, "hook-blocks.db") }) } }
    } as never);
    defer(() => state.dispose());
    stores = (await state.getRuntime()).stores;
    const router = (await state.getRouter()) as unknown as {
      POST(request: Request, context: { params: { path: string[] } }): Promise<Response>;
    };
    /** Dispatch `action`, wait for its record to end, and read its trace nodes off the stored items. */
    const dispatch = async (action: string) => {
      const kind = "hook-blocks-goal";
      const session = `s_${action}_${randomBytes(3).toString("hex")}`;
      const response = await router.POST(
        new Request(`http://goal/api/flows/${kind}/${session}/actions/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: USER, input: {} })
        }),
        { params: { path: [kind, session, "actions", action] } }
      );
      const id = ((await response.json()) as { request?: { id: string } }).request?.id ?? "";
      const status = await waitForRequestStatus(stores!, id);
      const record = await stores!.request.get(id);
      const nodes = new Map<string, Node>();
      for (const item of (record?.items ?? []) as Array<{ type: string; status?: string; provenance?: Prov }>) {
        const prov = item.provenance;
        if (prov === undefined) continue;
        const node = nodes.get(prov.blockInstanceId) ?? { ...prov };
        nodes.set(prov.blockInstanceId, node);
        if (item.type === "block_trace" && (item.status === "completed" || item.status === "failed")) node.status = item.status;
        if (item.type === "error") node.status = "failed";
      }
      const all = [...nodes.values()];
      const ran = proofs.filter((proof) => proof.requestId === id);
      return {
        id,
        status,
        error: (record?.result?.error as { message?: string } | undefined)?.message,
        ran: ran.map((proof) => proof.by),
        saw: (by: string) => ran.find((proof) => proof.by === by)?.saw,
        nodes: (name: string) => all.filter((node) => node.blockName === name),
        parentOf: (node: Node | undefined) => all.find((other) => other.blockInstanceId === node?.parentBlockInstanceId)?.blockName,
        pathOf: (node: Node | undefined) => node?.blockInstanceId.replace(/:\d+$/, ""),
        warns: () => warnings.filter((warning) => warning.requestId === id)
      };
    };
    return { dispatch, warnings };
  })
  .leg("a", "on an observe-only hook, .tap(h.block) and .sideChain(h.block) run every fill in order, and the next step gets the value unchanged", async ({ dispatch, check, equal, over, evidence }) => {
    const run = await dispatch("observe");
    check("completed", run.status === "completed", `observe ended ${run.status}: ${run.error ?? ""}`);
    const ran = over("observe · blocks that ran", run.ran);
    equal("tap-order", ran.filter((name) => fills.tap.includes(name)), fills.tap, "the .tap() placement's fills in the order they ran");
    equal("side-order", ran.filter((name) => fills.side.includes(name)), fills.side, "the .sideChain() placement's fills in the order they ran");
    equal("value-passes", run.saw(named("after-tap")), { v: stamp }, "what the step after the .tap() placement was handed");
    evidence(`tap ran ${fills.tap.length} fills and side chain ${fills.side.length}, each in its drawn order; the next step got { v } unchanged`);
  })
  .leg("b", "a hook with an outputSchema answers: .step(h.block) hands on its fill's answer, a .handler() combines answers, a wrong shape is refused by name", async ({ dispatch, check, equal, evidence }) => {
    const gate = await dispatch("gate");
    equal("answer-handed-on", gate.saw(named("after-gate")), { allow: false }, "what the step after .step(h.block) was handed");
    const combine = await dispatch("combine");
    check("both-ran", fills.vote.every((name) => combine.ran.includes(name)), `fills that ran: ${combine.ran.join(", ")}`);
    equal("combined", combine.saw(named("after-both")), { allow: false, votes: 2 }, "what the step after the .handler() was handed");
    const wrong = await dispatch("wrong");
    check(
      "wrong-shape-refused",
      wrong.status === "failed" && (wrong.error ?? "").includes(`Fill "${fills.wrong}" of hook "${decided.name}"`),
      `wrong ended ${wrong.status}: ${wrong.error ?? "no error"}`
    );
    evidence(`gate handed on { allow: false }; the handler combined ${fills.vote.length} answers; ${fills.wrong}'s wrong shape refused naming the fill and the hook`);
  })
  .leg("c", "every fill's trace node sits under its hook block, at fill[<fill name>][<n>], in a branch arm and a rescue handler too", async ({ dispatch, check, evidence }) => {
    const run = await dispatch("observe");
    const misplaced: string[] = [];
    for (const [name, point] of [...[...fills.tap, ...fills.side, fills.arm].map((fill) => [fill, observed.name]), [fills.rescue, failedPoint.name]]) {
      const node = run.nodes(name)[0];
      const parent = run.nodes(point).find((candidate) => candidate.blockInstanceId === node?.parentBlockInstanceId);
      const want = parent === undefined ? undefined : `${run.pathOf(parent)}/fill[${name}][0]`;
      if (node === undefined || parent === undefined || run.pathOf(node) !== want) {
        misplaced.push(`${name}: ${node === undefined ? "no trace node" : `at ${run.pathOf(node)} under ${run.parentOf(node) ?? "nothing"}`}`);
      }
    }
    check("fill-nests", misplaced.length === 0, misplaced.join("; "));
    evidence(`${fills.tap.length + fills.side.length + 2} fills each a child of its hook block at fill[<name>][0], the arm's and the rescue handler's included`);
  })
  .leg("d", "a kit fill reaches a .handler() placement", async ({ dispatch, check, evidence }) => {
    const run = await dispatch("kit");
    check("kit-fill-ran", run.status === "completed" && run.ran.includes(fills.kit), `kit ended ${run.status}; ran ${run.ran.join(", ")}`);
    check("kit-fill-nests", run.parentOf(run.nodes(fills.kit)[0]) === "raise", `${fills.kit}'s parent: ${run.parentOf(run.nodes(fills.kit)[0]) ?? "none"}`);
    evidence(`${fills.kit}, a kit's fill, ran under the "raise" .handler() placement`);
  })
  .leg("e", "the old forms and a hook() call with a block not in fills are refused by name", async ({ check, evidence }) => {
    const refusal = async (build: () => unknown): Promise<string> => {
      try {
        await build();
        return "";
      } catch (error) {
        return errorText(error);
      }
    };
    const seq = await refusal(() => (sequencer({ name: "old" }).step(start) as unknown as { hook(h: unknown): unknown }).hook(observed));
    check("sequencer-hook-refused", seq.includes(".hook() was removed") && seq.includes("h.block"), seq || "accepted");
    const declares = await refusal(() => handler({ name: "old", inputSchema: z.any(), declares: [observed], execute: () => ({}) } as never));
    check("declares-refused", declares.includes("declares was removed") && declares.includes("h.handler("), declares || "accepted");
    // ctx.hook() and a stranger to hook(), each on a real request.
    const ctxHook = handler({
      name: "ctx-hook",
      inputSchema: z.any(),
      execute: async (_input, ctx) => {
        await (ctx as unknown as { hook(h: unknown, v: unknown): Promise<void> }).hook(observed, { v: "x" });
      }
    });
    const stranger = observed.handler({
      name: "stranger",
      execute: async (input, _ctx, { hook }) => {
        await hook(proving(named("stranger")), input);
        return input;
      }
    });
    const runtime = await createFlowState({
      flows: [defineFlow({ kind: "hook-blocks-old", actions: { ctx: { inputSchema: z.any(), block: ctxHook }, stranger: { inputSchema: z.any(), block: sequencer({ name: "s" }).step(start).tap(stranger) } } } as never)()]
    } as never).getRuntime();
    const { runAction } = await import("@flow-state-dev/engine");
    const flow = runtime.registry.get("hook-blocks-old");
    const errorOf = async (actionName: string) =>
      (await runAction({ orgId: "org_default", flow, actionName, input: {}, userId: USER, sessionId: `s_${actionName}`, stores: runtime.stores, runtimeConfig: runtime.runtimeConfig } as never)).error?.message ?? "";
    const ctxError = await errorOf("ctx");
    check("ctx-hook-refused", ctxError.includes("ctx.hook() was removed") && ctxError.includes("h.handler("), ctxError || "accepted");
    const strangerError = await errorOf("stranger");
    check("stranger-refused", strangerError.includes(`not one of hook "${observed.name}"'s fills`), strangerError || "accepted");
    evidence(".hook(), declares and ctx.hook() refused naming h.block / h.handler(); hook() with a block not in fills refused by name");
  })
  .leg("f", "a failed fill is logged once and shows failed; with several the rest run and the block succeeds; with one it fails the block, and .rescue recovers", async ({ dispatch, check, equal, evidence }) => {
    const several = await dispatch("several");
    check("several-completed", several.status === "completed" && several.ran.includes(fills.after), `several ended ${several.status}; ran ${several.ran.join(", ")}`);
    equal(
      "one-warn",
      several.warns().map((warning) => [warning.point, warning.fill, warning.raisedBy]),
      [[observed.name, fills.fails, "several"]],
      "the warns for this request: point, fill, placing block"
    );
    const failed = several.nodes(fills.fails)[0];
    check("failed-node", failed?.status === "failed" && several.parentOf(failed) === observed.name, `${fills.fails}: ${failed === undefined ? "no trace node" : `${failed.status} under ${several.parentOf(failed)}`}`);
    check("block-succeeded", several.nodes(observed.name)[0]?.status === "completed", `the hook block reads ${several.nodes(observed.name)[0]?.status}`);
    const one = await dispatch("one");
    check("one-fails-block", one.status === "failed" && one.nodes(observed.name)[0]?.status === "failed", `one ended ${one.status}; hook block ${one.nodes(observed.name)[0]?.status}`);
    const recovers = await dispatch("recovers");
    check("rescue-recovers", recovers.status === "completed" && recovers.ran.includes(named("after-recovery")), `recovers ended ${recovers.status}; ran ${recovers.ran.join(", ")}`);
    evidence(`several: one warn naming ${observed.name}, ${fills.fails} and "several", its node failed, ${fills.after} ran, block completed; one: block failed; .rescue recovered it`);
  })
  .run();

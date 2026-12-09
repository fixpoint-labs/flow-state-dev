/**
 * Goal check — every lifecycle point takes an ordered list of blocks, through
 * one runner, and a fill after the action's block never fails the request.
 *
 * Real path, no mocking, no model, out of CI: a real `createFlowState` host on
 * SQLite, driven over its own router. See goal.md for the contract.
 *
 * Run: pnpm tsx goals/hooks/a-lifecycle-point-takes-a-list/run.mts
 */
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, defineHook, handler, sequencer, type BlockDefinition } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";
import { createFlowState, type StoreRegistry } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { waitForRequestStatus } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const USER = "u_hooks_goal";
/** The message the runner writes for a rescued fill. */
const RESCUED = "[flow-state] a hook fill failed and was rescued";

/** A proof a fill wrote from inside its own run. */
type Proof = { fill: string; requestId: string; status?: string; record?: string };

const stamp = randomBytes(3).toString("hex");
/** Fill names are drawn per run, so nothing below can be keyed on a literal. */
const named = (point: string, n: number) => `${point}-${n}-${stamp}`;
/** Each point's two fills, listed in an order drawn per run: the check must hold for either. */
const order = <T,>(pair: [T, T]): [T, T] => (Math.random() < 0.5 ? pair : [pair[1], pair[0]]);

const proofs: Proof[] = [];
let stores: StoreRegistry | undefined;

/** A fill that writes its proof, and for a request point, the status the record already holds. */
function proving(name: string): BlockDefinition<any, any> {
  return handler({
    name,
    inputSchema: z.any(),
    execute: async (input: { status?: string }, ctx) => {
      const requestId = ctx.request.identity.id;
      const record = input?.status === undefined ? undefined : (await stores?.request.get(requestId))?.status;
      proofs.push({ fill: name, requestId, ...(input?.status !== undefined ? { status: input.status, record } : {}) });
      return null;
    }
  });
}

/** A fill that throws, naming itself. */
function throwing(name: string): BlockDefinition<any, any> {
  return handler({
    name,
    inputSchema: z.any(),
    execute: (_input, ctx) => {
      proofs.push({ fill: name, requestId: ctx.request.identity.id });
      throw new Error(`${name} threw`);
    }
  });
}

const points = {
  started: order([named("requestStarted", 1), named("requestStarted", 2)]),
  finished: order([named("requestFinished", 1), named("requestFinished", 2)]),
  errored: order([named("actionErrored", 1), named("actionErrored", 2)]),
  completed: order([named("blockCompleted", 1), named("blockCompleted", 2)]),
  blockErrored: order([named("blockErrored", 1), named("blockErrored", 2)]),
  declaredSeq: order([named("sequencerHook", 1), named("sequencerHook", 2)]),
  declaredHandler: order([named("handlerHook", 1), named("handlerHook", 2)])
};
const fillsOf = (pair: [string, string]) => pair.map(proving);

const afterStep = defineHook({ name: `afterStep-${stamp}`, inputSchema: z.any() });
const midway = defineHook({ name: `midway-${stamp}`, inputSchema: z.any() });

/** Leg a's flow: two fills on every request and block point, plus a sequencer's and a handler's own point. */
function listFlow(): FlowInstance {
  const work = handler({
    name: "work",
    inputSchema: z.any(),
    declares: [midway],
    hooks: { [midway.name]: fillsOf(points.declaredHandler), blockCompleted: fillsOf(points.completed) },
    execute: async (_input, ctx) => {
      await ctx.hook(midway, { at: "midway" });
      return { ok: true };
    }
  });
  const breaks = handler({
    name: "breaks",
    inputSchema: z.any(),
    hooks: { blockErrored: fillsOf(points.blockErrored) },
    execute: () => {
      throw new Error("the action failed");
    }
  });
  return defineFlow({
    kind: "hooks-goal-list",
    request: { hooks: { requestStarted: fillsOf(points.started), requestFinished: fillsOf(points.finished) } },
    actions: {
      ok: {
        inputSchema: z.any(),
        block: sequencer({ name: "ok-seq", hooks: { [afterStep.name]: fillsOf(points.declaredSeq) } }).step(work).hook(afterStep)
      },
      bad: { inputSchema: z.any(), block: breaks, hooks: { actionErrored: fillsOf(points.errored) } }
    }
  } as never)() as FlowInstance;
}

const rescue = { thrower: named("throws", 1), next: named("next", 1) };

/** Leg b's flow: a requestFinished fill that throws, then one that proves it ran. */
function throwingFlow(): FlowInstance {
  return defineFlow({
    kind: "hooks-goal-throws",
    request: { hooks: { requestFinished: [throwing(rescue.thrower), proving(rescue.next)] } },
    actions: { ok: { inputSchema: z.any(), block: handler({ name: "answers", inputSchema: z.any(), execute: () => ({ ok: true }) }) } }
  } as never)() as FlowInstance;
}

await goal("hooks › a lifecycle point takes a list", { model: "n/a", issue: "FIX-3133" })
  .control("first-fill-only", {
    patches: [
      {
        module: "packages/engine/src/execution/run-observer.ts",
        from: String.raw`for \(let index = 0; index < fills\.length; index \+= 1\)`,
        to: "for (let index = 0; index < Math.min(fills.length, 1); index += 1)"
      }
    ],
    mustFail: ["a:all-fills-ran"],
    alsoRed: ["a:order", "b:next-ran"],
    legs: ["a", "b"]
  })
  .control("report-rethrows", {
    patches: [
      {
        module: "packages/engine/src/execution/run-observer.ts",
        from: String.raw`if \(rescue === "report"\) \{`,
        to: `if (rescue === "report") { throw error;`
      }
    ],
    mustFail: ["b:still-completed"],
    alsoRed: ["b:next-ran", "b:one-warn"],
    legs: ["b"]
  })
  .setup(async ({ scratch, defer }) => {
    const warnings: Array<{ message: string; context: Record<string, unknown> }> = [];
    const warn = console.warn;
    // The request's logger is the runtime's default here, which writes a warn to the console.
    console.warn = (message: unknown, context?: unknown) => {
      if (message === RESCUED) warnings.push({ message, context: (context ?? {}) as Record<string, unknown> });
      else warn(message, context);
    };
    defer(() => (console.warn = warn));
    const state = createFlowState({
      flows: [listFlow(), throwingFlow()],
      stores: { default: { primary: sqliteStores({ filename: join(scratch, "hooks.db") }) } }
    } as never);
    defer(() => state.dispose());
    stores = (await state.getRuntime()).stores;
    const router = (await state.getRouter()) as unknown as {
      POST(request: Request, context: { params: { path: string[] } }): Promise<Response>;
    };
    /** Dispatch `action` over the router and wait for the record to end. */
    const dispatch = async (kind: string, action: string) => {
      const session = `s_${action}_${randomBytes(3).toString("hex")}`;
      const response = await router.POST(
        new Request(`http://goal/api/flows/${kind}/${session}/actions/${action}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ userId: USER, input: {} })
        }),
        { params: { path: [kind, session, "actions", action] } }
      );
      const body = (await response.json()) as { request?: { id: string } };
      const id = body.request?.id ?? "";
      const status = await waitForRequestStatus(stores!, id);
      // A requestFinished fill runs after the terminal write: let it finish.
      await new Promise((resolve) => setTimeout(resolve, 150));
      return { id, status, http: response.status };
    };
    return { dispatch, warnings };
  })
  .leg("a", "two fills on each request and block point, and on a sequencer's and a handler's own point, all run in order", async ({ dispatch, check, equal, over, evidence }) => {
    const ok = await dispatch("hooks-goal-list", "ok");
    const bad = await dispatch("hooks-goal-list", "bad");
    check("dispatched", ok.status === "completed" && bad.status === "failed", `ok ended ${ok.status}, bad ended ${bad.status}`);

    const ran = (id: string) => proofs.filter((proof) => proof.requestId === id).map((proof) => proof.fill);
    const okRan = over("ok · fills that ran", ran(ok.id));
    const badRan = over("bad · fills that ran", ran(bad.id));
    const okWants = [...points.started, ...points.declaredHandler, ...points.completed, ...points.declaredSeq, ...points.finished];
    const badWants = [...points.started, ...points.blockErrored, ...points.errored, ...points.finished];
    const missing = [...okWants.filter((fill) => !okRan.includes(fill)), ...badWants.filter((fill) => !badRan.includes(fill))];
    check("all-fills-ran", missing.length === 0, `fills that wrote no proof: ${missing.join(", ")}`);
    equal("order", { ok: okRan, bad: badRan }, { ok: okWants, bad: badWants }, "the fills in the order they ran");

    const finished = proofs.filter((proof) => proof.status !== undefined && [ok.id, bad.id].includes(proof.requestId));
    const early = finished.filter((proof) => proof.record !== proof.status);
    check(
      "finished-sees-terminal",
      [ok.id, bad.id].every((id) => finished.some((proof) => proof.requestId === id)) && early.length === 0,
      `requestFinished fills read the record as ${JSON.stringify(finished.map((proof) => [proof.status, proof.record]))}`
    );
    evidence(`ok ran ${okRan.length} fills, bad ran ${badRan.length}, each list in its drawn order; requestFinished read the record already ${ok.status}/${bad.status}`);
  })
  .leg("b", "a requestFinished fill that throws is reported once, the next runs, and the request stays completed", async ({ dispatch, warnings, check, evidence }) => {
    const run = await dispatch("hooks-goal-throws", "ok");
    const record = await stores!.request.get(run.id);
    check("still-completed", run.status === "completed" && record?.status === "completed" && record?.result?.error === undefined, `the request ended ${run.status}, its record reads ${record?.status} ${JSON.stringify(record?.result?.error ?? null)}`);
    const next = proofs.some((proof) => proof.requestId === run.id && proof.fill === rescue.next);
    check("next-ran", next, `the fill after the one that threw, ${rescue.next}, wrote no proof`);
    const mine = warnings.filter((warning) => warning.context.requestId === run.id);
    check(
      "one-warn",
      mine.length === 1 && mine[0]!.context.point === "requestFinished" && mine[0]!.context.fill === rescue.thrower,
      `warns for this request: ${JSON.stringify(mine.map((warning) => warning.context))}`
    );
    evidence(`record ${record?.status}; ${rescue.next} ran; one warn naming requestFinished and ${rescue.thrower}`);
  })
  .leg("c", "an old field and an undeclared fill are refused as the flow is built, naming the replacement", ({ check, evidence }) => {
    const noop = handler({ name: "noop", inputSchema: z.any(), execute: () => null });
    const refusal = (build: () => unknown): string => {
      try {
        build();
        return "";
      } catch (error) {
        return errorText(error);
      }
    };
    const entry = { ok: { inputSchema: z.any(), block: noop } };
    const finishedOld = refusal(() => defineFlow({ kind: "old-finished", request: { onFinished: noop }, actions: entry } as never)());
    check("on-finished-refused", finishedOld.includes("request.onFinished") && finishedOld.includes("request.hooks.requestFinished"), `request.onFinished: ${finishedOld || "accepted"}`);
    const completedOld = refusal(() => defineFlow({ kind: "old-completed", request: { onCompleted: noop }, actions: entry } as never)());
    check("on-completed-refused", completedOld.includes("request.onCompleted") && completedOld.includes("request.hooks.requestFinished"), `request.onCompleted: ${completedOld || "accepted"}`);
    const block = sequencer({ name: "plain", hooks: { [afterStep.name]: [noop] } }).step(noop);
    const undeclared = refusal(() => defineFlow({ kind: "undeclared", actions: { ok: { inputSchema: z.any(), block } } } as never)());
    check("undeclared-refused", undeclared.includes(`"plain"`) && undeclared.includes(`"${afterStep.name}"`), `a fill on a block that does not declare the point: ${undeclared || "accepted"}`);
    evidence("request.onFinished and request.onCompleted refused naming request.hooks.requestFinished; an undeclared fill refused naming the block and the point");
  })
  .run();

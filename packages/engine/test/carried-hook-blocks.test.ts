// FIX-3143 D1.
/**
 * A hook block a collection carries: every flow that declares the collection
 * places it, and the package that writes the collection raises it from
 * whichever block is writing (`raiseCarriedHook`).
 *
 * Why it matters: a task ledger is written from many blocks (a claim gate, a
 * result recorder, a cancel tool, a pass). If each had to place the point as
 * its own child, a writer added later would silently raise nothing. The
 * ledger is what they all share, so a kit's fill must reach the point in any
 * flow that declares it, at a path keyed by what the raise is about, so a
 * replayed raise finds its recorded run instead of running the fill again.
 */
import { DEFAULT_ORG_ID, defineFlow, defineHook, defineResourceCollection, handler, sequencer, type HookSlotFill } from "@flow-state-dev/core";
import { raiseCarriedHook, SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { continueRequest, createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";

const ended = defineHook({ name: "test.ended", inputSchema: z.object({ taskId: z.string() }) });

/** A collection that carries one placement of `ended`, as a task ledger carries its points. */
function carrying() {
  const block = ended.block;
  const collection = Object.assign(defineResourceCollection({ pattern: "rows/**", scope: "session", stateSchema: z.object({}) }), {
    __hookBlocks: [block]
  });
  return { collection, block };
}

/** A fill that writes what it was handed, from inside its own run. */
function recording(log: string[]) {
  return handler({
    name: "kit-on-ended",
    inputSchema: z.any(),
    execute: (input: { taskId: string }) => {
      log.push(`ended:${input.taskId}`);
      return {};
    }
  });
}

/** A writer of the collection: it raises the carried point, keyed by the task, then goes on. */
function writer(block: ReturnType<typeof carrying>["block"], resources?: Record<string, unknown>, after?: (ctx: BlockContext) => Promise<void>) {
  return handler({
    name: "writer",
    inputSchema: z.any(),
    ...(resources !== undefined ? { resources: resources as never } : {}),
    execute: async (_input, ctx) => {
      await raiseCarriedHook(ctx as never, block, { taskId: "t1" }, ["rows", "t1"]);
      await after?.(ctx as never);
      return {};
    }
  });
}

type Built = ReturnType<ReturnType<typeof defineFlow>>;

function flowOf(kind: string, block: unknown, options: { fills?: HookSlotFill[]; resources?: Record<string, unknown> } = {}): Built {
  return defineFlow({
    kind,
    ...(options.fills !== undefined ? { session: { [SESSION_HOOK_FILLS]: options.fills } } : {}),
    ...(options.resources !== undefined ? { resources: options.resources } : {}),
    actions: { run: { inputSchema: z.any(), block } }
  } as never)();
}

type Prov = { blockName: string; blockInstanceId: string; parentBlockInstanceId?: string };

async function run(flow: Built) {
  const stores = createInMemoryStores();
  const result = await runAction({ orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", sessionId: "s1", stores, runtimeConfig: {} as never });
  const record = await stores.request.get(result.requestId!);
  const nodes = ((record?.items ?? []) as Array<{ provenance?: Prov }>).flatMap((item) => (item.provenance === undefined ? [] : [item.provenance]));
  const named = (name: string) => nodes.find((node) => node.blockName === name);
  return { ...result, named };
}

describe("a hook block a collection carries", () => {
  it("is placed in a flow whose block declares the collection: a kit's fill runs as a traced child of the raising block, at a path keyed by the raise", async () => {
    const log: string[] = [];
    const { collection, block } = carrying();
    const result = await run(flowOf("carried-by-block", writer(block, { rows: collection }), { fills: [{ hook: ended, block: recording(log) }] }));

    expect(result.error).toBeUndefined();
    expect(log).toEqual(["ended:t1"]);
    const point = result.named("test.ended");
    expect(point?.parentBlockInstanceId).toBe(result.named("writer")?.blockInstanceId);
    expect(point?.blockInstanceId).toMatch(/\/hook\[test\.ended\]\[rows\]\[t1\]:\d+$/);
  });

  it("is placed in a flow that declares the collection itself, not on a block", async () => {
    const log: string[] = [];
    const { collection, block } = carrying();
    const flow = flowOf("carried-by-flow", writer(block), { fills: [{ hook: ended, block: recording(log) }], resources: { rows: collection } });
    const result = await run(flow);

    expect(result.error).toBeUndefined();
    expect(log).toEqual(["ended:t1"]);
  });

  it("runs nothing, and fails nothing, in a flow whose kit fills it with nothing", async () => {
    const { collection, block } = carrying();
    const result = await run(flowOf("carried-unfilled", writer(block, { rows: collection })));

    expect(result.error).toBeUndefined();
    expect(result.named("test.ended")).toBeDefined();
  });

  it("takes a kit's fills only: a block's own hooks config naming it is refused when the flow is built", () => {
    const { collection, block } = carrying();
    const own = sequencer({ name: "own", hooks: { [ended.name]: [recording([])] } }).step(writer(block, { rows: collection }));

    expect(() => flowOf("carried-own-fill", own)).toThrow(/places no "test\.ended" hook block/);
  });

  it("is not run again when a replay raises it at the same key: the replay finds its recorded run", async () => {
    const log: string[] = [];
    const { collection, block } = carrying();
    const parkOnce = async (ctx: BlockContext) => {
      await ctx.suspend!({ reason: "user_approval", message: "go on?" });
    };
    const flow = flowOf("carried-replay", writer(block, { rows: collection }, parkOnce), { fills: [{ hook: ended, block: recording(log) }] });

    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const runtimeConfig = { durabilityProvider: provider };
    const initial = await runAction({ orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", sessionId: "s1", stores, runtimeConfig });
    const requestId = initial.requestId!;
    expect((await stores.request.get(requestId))?.status).toBe("suspended");
    const [suspension] = (await provider.listSuspended({ status: "pending" })).filter((s) => s.requestId === requestId);
    await provider.suspend({ ...suspension!, status: "approved", resolvedAt: Date.now(), resumeData: { ok: true } });
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registry,
      resumeContext: { suspensionId: suspension!.suspensionId, action: "approve", data: { ok: true }, resumedBy: "reviewer" },
      runtimeConfig
    });
    await finished;

    expect((await stores.request.get(requestId))?.status).toBe("completed");
    expect(log).toEqual(["ended:t1"]);
  });
});

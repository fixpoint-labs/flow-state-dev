/**
 * A capability's preset fills a point, on a real request.
 *
 * Why it matters: a capability that carries its own write half (memory's
 * capture) is listed once, and its fill reaches the one block that lists it and
 * declares the point. A fill that ran twice, ran on a block that never declared
 * the point, or slipped in at run time would bring back the second half an app
 * wires by hand. Each check reads what the fills wrote while they ran.
 */
import {
  DEFAULT_ORG_ID,
  defineCapability,
  defineFlow,
  defineHook,
  handler,
  sequencer
} from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

const reviewed = defineHook({ name: "reviewed", inputSchema: z.object({ verdict: z.string() }) });

/** A fill that writes `label` and the value it was handed. */
function recording(log: string[], label: string) {
  return handler({
    name: `fill-${label}`,
    inputSchema: z.any(),
    execute: (input: { verdict?: string }) => {
      log.push(`${label}:${input?.verdict ?? "?"}`);
      return { ignored: true };
    }
  });
}

const judge = handler({
  name: "judge",
  inputSchema: z.any(),
  outputSchema: z.object({ verdict: z.string() }),
  execute: () => ({ verdict: "ship" })
});

/** A capability whose `record` preset fills `point` with `fills`. */
function filling(name: string, point: string, fills: ReturnType<typeof handler>[]) {
  return defineCapability({ name, presets: { record: { hooks: { [point]: fills } } } });
}

async function run(flow: ReturnType<ReturnType<typeof defineFlow>>) {
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    input: {},
    userId: "u1",
    sessionId: "s1",
    stores: createInMemoryStores(),
    runtimeConfig: {} as never
  });
  return { ...result, status: result.error === undefined ? "completed" : "failed" };
}

function flowOf(kind: string, block: unknown) {
  return defineFlow({ kind, actions: { run: { inputSchema: z.any(), block } } } as never)();
}

describe("a capability preset's hooks", () => {
  it("fill a hook block the listing block places, once per run", async () => {
    const log: string[] = [];
    const cap = filling("audit", "reviewed", [recording(log, "cap")]);
    const block = sequencer({ name: "review", uses: [cap] }).step(judge).tap(reviewed.block);
    const result = await run(flowOf("cap-fills", block));
    expect(result.status).toBe("completed");
    expect(log).toEqual(["cap:ship"]);
  });

  it("run after the block's own fills, then capabilities in uses order", async () => {
    for (const order of [["one", "two"], ["two", "one"]] as const) {
      const log: string[] = [];
      const caps = order.map((label) => filling(`cap-${label}`, "reviewed", [recording(log, label)]));
      const block = sequencer({ name: "review", uses: caps, hooks: { reviewed: [recording(log, "own")] } })
        .step(judge)
        .tap(reviewed.block);
      await run(flowOf(`cap-order-${order.join("-")}`, block));
      expect(log).toEqual(["own:ship", ...order.map((label) => `${label}:ship`)]);
    }
  });

  it("run nothing when the app turns the preset off with .with()", async () => {
    const log: string[] = [];
    const cap = filling("audit", "reviewed", [recording(log, "cap")]);
    const block = sequencer({ name: "review", uses: [cap.with({ record: false })] }).step(judge).tap(reviewed.block);
    await run(flowOf("cap-off", block));
    expect(log).toEqual([]);
  });

  it("fill a block lifecycle point the capability alone fills (blockCompleted)", async () => {
    const log: string[] = [];
    const cap = filling("audit", "blockCompleted", [recording(log, "cap")]);
    const block = handler({ name: "judged", inputSchema: z.any(), uses: [cap], execute: () => ({ verdict: "kept" }) });
    const result = await run(flowOf("cap-block-completed", block));
    expect(result.status).toBe("completed");
    expect(log).toEqual(["cap:kept"]);
  });

  it("are refused as the flow is built on a block that lists the capability but places no hook block of the point", () => {
    const cap = filling("audit", "reviewed", [recording([], "cap")]);
    const block = sequencer({ name: "review", uses: [cap] }).step(judge);
    expect(() => flowOf("cap-undeclared", block)).toThrow(
      /capability "audit".*preset "record".*hook "reviewed".*"review" places no "reviewed" hook block/
    );
  });

  it("never fill a hook block an inner block places when only an outer block lists the capability", () => {
    const log: string[] = [];
    const cap = filling("audit", "reviewed", [recording(log, "cap")]);
    const inner = sequencer({ name: "inner" }).step(judge).tap(reviewed.block);
    // The outer block lists the capability but places no hook block: refused, not passed down.
    const outer = sequencer({ name: "outer", uses: [cap] }).step(inner);
    expect(() => flowOf("cap-outer", outer)).toThrow(/"outer" places no "reviewed" hook block/);
  });
});

// `.asTool()` wraps a block in a transparent handler that runs it. The inner
// block runs its own points with its capability's fills; the wrapper must
// not install them again, or a `blockCompleted` fill runs twice and a fill for
// a hook block only the inner block places refuses the wrapper.
describe("a capability-filled block wrapped with .asTool()", () => {
  it("runs the capability's blockCompleted fill once, on the inner block", async () => {
    const log: string[] = [];
    const cap = filling("audit", "blockCompleted", [recording(log, "cap")]);
    const inner = handler({ name: "judged", inputSchema: z.any(), uses: [cap], execute: () => ({ verdict: "kept" }) });
    const result = await run(flowOf("cap-as-tool", sequencer({ name: "outer" }).step(inner.asTool())));
    expect(result.status).toBe("completed");
    expect(log).toEqual(["cap:kept"]);
  });

  it("builds when the capability fills a hook block only the inner block places", async () => {
    const log: string[] = [];
    const cap = filling("audit", "reviewed", [recording(log, "cap")]);
    const inner = sequencer({ name: "review", uses: [cap] }).step(judge).tap(reviewed.block);
    const result = await run(flowOf("cap-as-tool-custom", sequencer({ name: "outer" }).step(inner.asTool())));
    expect(result.status).toBe("completed");
    expect(log).toEqual(["cap:ship"]);
  });
});

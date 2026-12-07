/**
 * Hooks on a real request: a block declares a point, its config fills it, and
 * the engine's one list runner runs every fill, in order, by the rule the
 * declaration sets.
 *
 * Why it matters: a point that runs only its first fill, or runs fills the
 * declaring block didn't ask for, is the single-callback option this replaces
 * with an extra step. Each check reads what the fills themselves wrote while
 * they ran, never the resolved list.
 */
import { defineFlow, defineHook, handler, router, sequencer } from "@flow-state-dev/core";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const reviewed = defineHook({ name: "reviewed", inputSchema: z.object({ verdict: z.string() }) });

/** A fill that writes `label` and the value it was handed, from inside its own run. */
function recording(log: string[], label: string) {
  return handler({
    name: `fill-${label}`,
    inputSchema: z.object({ verdict: z.string() }),
    execute: (input) => {
      log.push(`${label}:${input.verdict}`);
      return { ignored: true };
    }
  });
}

/** A fill that throws. */
function failing(log: string[], label: string) {
  return handler({
    name: `fill-${label}`,
    inputSchema: z.any(),
    execute: () => {
      log.push(`${label}:threw`);
      throw new Error(`${label} failed`);
    }
  });
}

const judge = handler({
  name: "judge",
  inputSchema: z.any(),
  outputSchema: z.object({ verdict: z.string() }),
  execute: () => ({ verdict: "ship" })
});

async function run(flow: ReturnType<ReturnType<typeof defineFlow>>, logger?: object) {
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    input: {},
    userId: "u1",
    sessionId: "s1",
    stores: createInMemoryStores(),
    runtimeConfig: (logger === undefined ? {} : { logger }) as never
  });
  return { ...result, status: result.error === undefined ? "completed" : "failed" };
}

/** A one-action flow whose action is `block`. */
function flowOf(kind: string, block: ReturnType<typeof sequencer> | ReturnType<typeof handler>) {
  return defineFlow({ kind, actions: { run: { inputSchema: z.any(), block } } } as never)();
}

describe("a sequencer's .hook()", () => {
  it("runs every fill its config lists, in that order, with the running value, and passes the value on", async () => {
    for (const order of [["a", "b"], ["b", "a"]] as const) {
      const log: string[] = [];
      const fills = order.map((label) => recording(log, label));
      const block = sequencer({ name: "review", hooks: { reviewed: fills } })
        .step(judge)
        .hook(reviewed)
        .step(handler({ name: "after", inputSchema: z.object({ verdict: z.string() }), execute: (input) => ({ after: input.verdict }) }));

      const result = await run(flowOf(`hook-order-${order.join("")}`, block));

      expect(result.status).toBe("completed");
      expect(log).toEqual(order.map((label) => `${label}:ship`));
      expect(result.output).toEqual({ after: "ship" });
    }
  });

  it("fails the step when a fill throws and the declaration sets no rescue, as .tap() does", async () => {
    const log: string[] = [];
    const block = sequencer({ name: "review", hooks: { reviewed: [failing(log, "a"), recording(log, "b")] } })
      .step(judge)
      .hook(reviewed);

    const result = await run(flowOf("hook-default-fails", block));

    expect(result.status).toBe("failed");
    expect(log).toEqual(["a:threw"]);
  });

  it("with rescue 'report', logs one warn naming the point and the fill, runs the next fill, and completes", async () => {
    const log: string[] = [];
    const warnings: Array<{ message: string; context: Record<string, unknown> }> = [];
    const logger = { warn: (message: string, context: Record<string, unknown>) => warnings.push({ message, context }) };
    const block = sequencer({ name: "review", hooks: { reviewed: [failing(log, "a"), recording(log, "b")] } })
      .step(judge)
      .hook(reviewed, { rescue: "report" });

    const result = await run(flowOf("hook-report", block), logger);

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:threw", "b:ship"]);
    const rescued = warnings.filter((warning) => warning.context.point === "reviewed");
    expect(rescued).toHaveLength(1);
    expect(rescued[0]!.context).toMatchObject({ point: "reviewed", fill: "fill-a", raisedBy: "review" });
  });

  it("with rescue handlers, runs the first that matches and goes on", async () => {
    const log: string[] = [];
    const recover = handler({ name: "recover", inputSchema: z.any(), execute: (error: Error) => { log.push(`rescued:${error.message}`); } });
    const block = sequencer({ name: "review", hooks: { reviewed: [failing(log, "a"), recording(log, "b")] } })
      .step(judge)
      .hook(reviewed, { rescue: [{ block: recover }] });

    const result = await run(flowOf("hook-rescue-handlers", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:threw", "rescued:a failed", "b:ship"]);
  });

  it("alongside, runs the fills as side-chain work that drains before the request ends", async () => {
    const log: string[] = [];
    const slow = handler({
      name: "fill-slow",
      inputSchema: z.any(),
      execute: async () => {
        await sleep(30);
        log.push("slow:wrote");
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [slow] } })
      .step(judge)
      .hook(reviewed, { alongside: true })
      .tap(handler({ name: "next", inputSchema: z.any(), execute: () => { log.push("next:ran"); } }));

    const result = await run(flowOf("hook-alongside", block));

    expect(result.status).toBe("completed");
    // The step after the point did not wait for the fill; the request did.
    expect(log).toEqual(["next:ran", "slow:wrote"]);
  });

  it("alongside, joins the raising sequencer's scope, so .waitForSideChain() waits for the fills as it does for .sideChain()", async () => {
    const log: string[] = [];
    const slow = handler({
      name: "fill-slow",
      inputSchema: z.any(),
      execute: async () => {
        await sleep(30);
        log.push("slow:wrote");
      }
    });
    const block = sequencer({ name: "review", hooks: { reviewed: [slow] } })
      .step(judge)
      .hook(reviewed, { alongside: true })
      .waitForSideChain()
      .tap(handler({ name: "next", inputSchema: z.any(), execute: () => { log.push("next:ran"); } }));

    const result = await run(flowOf("hook-alongside-barrier", block));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["slow:wrote", "next:ran"]);
  });
});

describe("a handler's ctx.hook()", () => {
  it("runs the fills of a point the handler declares", async () => {
    const log: string[] = [];
    const settle = handler({
      name: "settle",
      inputSchema: z.any(),
      declares: [reviewed],
      hooks: { reviewed: [recording(log, "a"), recording(log, "b")] },
      execute: async (_input, ctx) => {
        await ctx.hook(reviewed, { verdict: "first" });
        await ctx.hook(reviewed, { verdict: "second" });
        return { ok: true };
      }
    });

    const result = await run(flowOf("ctx-hook", settle));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:first", "b:first", "a:second", "b:second"]);
  });

  it("refuses a point the handler does not declare", async () => {
    const other = defineHook({ name: "other", inputSchema: z.any() });
    const settle = handler({
      name: "settle",
      inputSchema: z.any(),
      declares: [reviewed],
      execute: async (_input, ctx) => {
        await ctx.hook(other, {});
      }
    });

    const result = await run(flowOf("ctx-hook-undeclared", settle));

    expect(result.status).toBe("failed");
    expect(result.error?.message).toMatch(/raised hook "other", which it does not declare/);
  });
});

describe("a route a router adapts at run time", () => {
  it("raises with the fills of the route it was adapted from", async () => {
    const log: string[] = [];
    const settle = handler({
      name: "settle",
      inputSchema: z.any(),
      declares: [reviewed],
      hooks: { reviewed: [recording(log, "a"), recording(log, "b")] },
      execute: async (_input, ctx) => {
        await ctx.hook(reviewed, { verdict: "routed" });
        return { ok: true };
      }
    });
    // The selector hands back a fresh definition the build walk never saw.
    const pick = router({ name: "pick", inputSchema: z.any(), routes: [settle], execute: () => settle.connectInput((value: unknown) => value) });

    const result = await run(flowOf("hook-adapted-route", pick));

    expect(result.status).toBe("completed");
    expect(log).toEqual(["a:routed", "b:routed"]);
  });
});

describe("resolving fills as the flow is built", () => {
  it("refuses a fill on a block that does not declare the point, naming both", () => {
    const block = sequencer({ name: "plain", hooks: { reviewed: [recording([], "a")] } }).step(judge);
    expect(() => flowOf("undeclared-fill", block)).toThrow(/block "plain" fills hook "reviewed", but "plain" does not declare "reviewed"/);
  });

  it("refuses two different hooks with one name", () => {
    const twin = defineHook({ name: "reviewed", inputSchema: z.any() });
    const block = sequencer({ name: "both" }).step(judge).hook(reviewed).hook(twin);
    expect(() => flowOf("two-hooks-one-name", block)).toThrow(/two hooks are named "reviewed"/);
  });
});

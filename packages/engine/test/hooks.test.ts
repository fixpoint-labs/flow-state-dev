/**
 * The engine-raised points on a real request: the request, action and block
 * lifecycle points take lists, and the engine's one list runner runs every
 * fill, in order, by the rule the point's declaration sets. A hook a flow
 * places as a block is `hook-blocks.test.ts`.
 *
 * Why it matters: a point that runs only its first fill is the
 * single-callback option this replaces. Each check reads what the fills
 * themselves wrote while they ran, never the resolved list.
 */
import { defineFlow, defineHook, handler, router, sequencer } from "@flow-state-dev/core";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { continueRequest, createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";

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

/** A fill that writes `label` and what it reads from its input, from inside its own run. */
function seeing(log: string[], label: string, read: (input: any) => string = () => "") {
  return handler({
    name: `seen-${label}`,
    inputSchema: z.any(),
    execute: (input) => {
      const value = read(input);
      log.push(value === "" ? label : `${label}:${value}`);
      return null;
    }
  });
}

/** A fill that throws `label failed`. */
function throwing(log: string[], label: string) {
  return handler({
    name: `throws-${label}`,
    inputSchema: z.any(),
    execute: () => {
      log.push(`${label}:threw`);
      throw new Error(`${label} failed`);
    }
  });
}

const answer = handler({ name: "answer", inputSchema: z.any(), execute: () => ({ ok: true }) });
const boom = handler({ name: "boom", inputSchema: z.any(), execute: () => { throw new Error("the action failed"); } });

/**
 * The lifecycle points take lists, through the one runner. Each check reads
 * what the fills wrote while they ran, never the resolved list: a runner that
 * ran only the first fill would pass a check on the list.
 */
describe("the lifecycle points take a list", () => {
  it("requestStarted runs every fill in order before the action, and one that throws fails the request", async () => {
    const log: string[] = [];
    const started = defineFlow({
      kind: "started-list",
      request: { hooks: { requestStarted: [seeing(log, "a", (i) => i.actionName), seeing(log, "b", (i) => i.actionName)] } },
      actions: { run: { inputSchema: z.any(), block: seeing(log, "action") } }
    } as never)();
    expect((await run(started)).status).toBe("completed");
    expect(log).toEqual(["a:run", "b:run", "action"]);

    log.length = 0;
    const refuses = defineFlow({
      kind: "started-throws",
      request: { hooks: { requestStarted: [throwing(log, "a"), seeing(log, "b")] } },
      actions: { run: { inputSchema: z.any(), block: seeing(log, "action") } }
    } as never)();
    await expect(run(refuses)).rejects.toThrow("a failed");
    expect(log).toEqual(["a:threw"]);
  });

  it("requestFinished runs after the record is terminal; a fill that throws is reported once, the next runs, the request stays completed", async () => {
    const log: string[] = [];
    const warnings: Array<{ message: string; context: Record<string, unknown> }> = [];
    const logger = { warn: (message: string, context: Record<string, unknown>) => warnings.push({ message, context }) };
    const stores = createInMemoryStores();
    const statusAtFill = handler({
      name: "status-at-fill",
      inputSchema: z.any(),
      execute: async (input: { requestId: string; status: string }) => {
        log.push(`record:${(await stores.request.get(input.requestId))?.status}`);
        log.push(`heard:${input.status}`);
        return null;
      }
    });
    const flow = defineFlow({
      kind: "finished-list",
      request: { hooks: { requestFinished: [statusAtFill, throwing(log, "a"), seeing(log, "b")] } },
      actions: { run: { inputSchema: z.any(), block: answer } }
    } as never)();

    const result = await runAction({
      orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", sessionId: "s1", requestId: "req_finished",
      stores, runtimeConfig: { logger } as never
    });

    expect(result.error).toBeUndefined();
    expect((await stores.request.get("req_finished"))?.status).toBe("completed");
    expect(log).toEqual(["record:completed", "heard:completed", "a:threw", "b"]);
    const rescued = warnings.filter((warning) => warning.context.point === "requestFinished");
    expect(rescued).toHaveLength(1);
    expect(rescued[0]!.context).toMatchObject({ point: "requestFinished", fill: "throws-a", requestId: "req_finished" });
  });

  it("actionErrored runs every fill on a failed request; one that throws is reported, and the request's own error stands", async () => {
    const log: string[] = [];
    const warnings: Array<{ context: Record<string, unknown> }> = [];
    const logger = { warn: (_message: string, context: Record<string, unknown>) => warnings.push({ context }), error: () => {} };
    const flow = defineFlow({
      kind: "errored-list",
      actions: {
        run: { inputSchema: z.any(), block: boom, hooks: { actionErrored: [throwing(log, "a"), seeing(log, "b", (i) => i.error.message)] } }
      }
    } as never)();

    const result = await run(flow, logger);

    expect(result.status).toBe("failed");
    expect(result.error?.message).toBe("the action failed");
    expect(log).toEqual(["a:threw", "b:the action failed"]);
    expect(warnings.filter((warning) => warning.context.point === "actionErrored")).toHaveLength(1);
  });

  it("blockCompleted and blockErrored run every fill, in order, reading the raising block's sequencer state", async () => {
    const log: string[] = [];
    const state = z.object({ mark: z.string().default("unset") });
    const readMark = (label: string) =>
      handler({
        name: `mark-${label}`,
        inputSchema: z.any(),
        execute: (_input, ctx) => {
          log.push(`${label}:${(ctx.sequencer?.state as { mark?: string } | undefined)?.mark}`);
          return null;
        }
      });
    const marks = (fails: boolean) =>
      handler({
        name: fails ? "marks-then-throws" : "marks",
        inputSchema: z.any(),
        sequencerStateSchema: state,
        hooks: fails
          ? { blockErrored: [readMark("e1"), seeing(log, "e2", (error: Error) => error.message)] }
          : { blockCompleted: [readMark("c1"), seeing(log, "c2", (output: { ok: boolean }) => String(output.ok))] },
        execute: async (_input, ctx) => {
          await ctx.sequencer!.patchState({ mark: "set" });
          if (fails) throw new Error("step threw");
          return { ok: true };
        }
      });
    const seqOf = (fails: boolean) => sequencer({ name: fails ? "seq-fails" : "seq-ok", stateSchema: state }).step(marks(fails));

    expect((await run(flowOf("block-completed", seqOf(false)))).status).toBe("completed");
    expect(log).toEqual(["c1:set", "c2:true"]);

    log.length = 0;
    const failed = await run(flowOf("block-errored", seqOf(true)));
    expect(failed.status).toBe("failed");
    expect(failed.error?.message).toBe("step threw");
    expect(log).toEqual(["e1:set", "e2:step threw"]);
  });

  it("a blockCompleted fill that throws fails the block, as onCompleted did", async () => {
    const log: string[] = [];
    const block = handler({ name: "done", inputSchema: z.any(), hooks: { blockCompleted: [throwing(log, "c")] }, execute: () => ({ ok: true }) });
    const result = await run(flowOf("block-completed-throws", block));
    expect(result.status).toBe("failed");
    expect(result.error?.message).toBe("c failed");
  });
});

describe("lifecycle fills resolve when the flow is built", () => {
  it("runs the fills defineFlow resolved, and none from request.hooks on an instance it did not resolve", async () => {
    const log: string[] = [];
    const flow = defineFlow({
      kind: "resolved-lifecycle",
      request: { hooks: { requestFinished: [seeing(log, "resolved")] } },
      actions: { run: { inputSchema: z.any(), block: answer } }
    } as never)();
    expect((await run(flow)).status).toBe("completed");
    expect(log).toEqual(["resolved"]);

    // The same config on an instance with nothing resolved runs nothing: the
    // runtime reads the resolved fills, never the config.
    log.length = 0;
    const unresolved = { ...flow, lifecycleFills: undefined };
    expect((await run(unresolved as never)).status).toBe("completed");
    expect(log).toEqual([]);
  });
});

describe("a .connectOutput() copy", () => {
  it("runs its blockCompleted fills on the authored output, before the mapper", async () => {
    const log: string[] = [];
    const block = handler({
      name: "authored",
      inputSchema: z.any(),
      hooks: { blockCompleted: [seeing(log, "completed", (output: { n: number }) => String(output.n))] },
      execute: () => ({ n: 7 })
    }).connectOutput((output) => ({ mapped: output.n * 2 }));
    const result = await run(flowOf("connect-output-completed", block as never));
    expect(result.status).toBe("completed");
    expect(result.output).toEqual({ mapped: 14 });
    expect(log).toEqual(["completed:7"]);
  });

  it("runs them once when the copy is copied again", async () => {
    const log: string[] = [];
    const block = handler({
      name: "authored",
      inputSchema: z.any(),
      hooks: { blockCompleted: [seeing(log, "completed", (output) => JSON.stringify(output))] },
      execute: () => ({ n: 7 })
    })
      .connectOutput((output) => ({ mapped: output.n * 2 }))
      .connectOutput((output) => output.mapped + 1);
    const result = await run(flowOf("connect-output-twice", block as never));
    expect(result.status).toBe("completed");
    expect(result.output).toBe(15);
    expect(log).toEqual(['completed:{"n":7}']);
  });
});

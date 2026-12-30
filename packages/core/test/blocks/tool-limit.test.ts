/**
 * A tool limit (`flowTools.defaults.timeoutMs`) stops the tool, not just the
 * wait for it: the attempt's `ctx.signal` aborts at the limit, so a tool that
 * reads its signal ends there. A retry starts only after the attempt before it
 * was aborted, a person's stop still reads as a cancel, and background work
 * the tool started keeps the request's own signal.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildToolExecutor, type ToolExecutorConfig } from "../../src/blocks/internal/tool-executor";
import { isAbortLike } from "../../src/errors/abort";
import type { BlockContext, RetryPolicy } from "../../src/types/block";
import { createMockContext } from "../helpers";

function makeTool(name: string, run: (args: unknown, ctx: BlockContext) => Promise<unknown>) {
  return { name, kind: "handler" as const, description: name, inputSchema: {}, config: {}, run, _substrate: { run } } as any;
}

function config(defaults: { timeoutMs?: number; retry?: RetryPolicy }): ToolExecutorConfig {
  return {
    flowTools: { defaults } as ToolExecutorConfig["flowTools"],
    generatorBlockName: "gen",
    itemVisibility: undefined,
    agentName: undefined,
    statusGuard: { active: 0, saved: "" },
  };
}

/** Resolves once `signal` aborts: a tool that stops only by reading its signal. */
const untilAborted = (signal: AbortSignal) =>
  new Promise<never>((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));

/**
 * A context with an execution scope the way the runtime builds one: a child
 * whose `ctx.signal` is the override when one is passed, and whose background
 * signal is the override for it or else the parent's.
 */
function scopedContext(overrides: Partial<BlockContext> = {}) {
  const scopes: Array<{ instanceId: string; signal: AbortSignal; sideChainSignal: AbortSignal | undefined }> = [];
  const ctx = createMockContext(overrides as never);
  ctx._withExecutionScope = async (parent, execute, signalOverride, sideChainSignalOverride) => {
    const child: BlockContext = {
      ...ctx,
      signal: signalOverride ?? ctx.signal,
      _requestSideChainSignal: sideChainSignalOverride ?? ctx._requestSideChainSignal,
    };
    scopes.push({ instanceId: parent.instanceId, signal: child.signal!, sideChainSignal: child._requestSideChainSignal });
    return execute(child);
  };
  return { ctx, scopes };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("a tool limit stops the tool", () => {
  it("aborts the tool's ctx.signal at the limit and tells the caller which tool timed out after how long", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const tool = makeTool("slow", (_args, toolCtx) => {
      signals.push(toolCtx.signal!);
      return untilAborted(toolCtx.signal!);
    });
    const { ctx } = scopedContext();
    const execute = buildToolExecutor(tool, config({ timeoutMs: 1_000 }), ctx);

    const settled = execute({}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await settled;

    expect((error as Error).message).toBe('tool "slow" timed out after 1s');
    expect(signals).toHaveLength(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(isAbortLike(error)).toBe(false);
  });

  /**
   * The POC's three copies at once: with a retry policy, each retry must start
   * only after the attempt before it was told to stop, and in a scope of its
   * own, so one call never runs as two tools that read their signal.
   */
  it("starts each retry only after the attempt before it was aborted, each in its own scope", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const abortedBeforeStart: boolean[] = [];
    const tool = makeTool("slow", (_args, toolCtx) => {
      abortedBeforeStart.push(signals.every((s) => s.aborted));
      signals.push(toolCtx.signal!);
      return untilAborted(toolCtx.signal!);
    });
    const { ctx, scopes } = scopedContext();
    const execute = buildToolExecutor(tool, config({ timeoutMs: 1_000, retry: { maxAttempts: 3, baseDelayMs: 0 } }), ctx);

    const settled = execute({}, { toolCallId: "call_1" }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await settled;

    expect(abortedBeforeStart).toEqual([true, true, true]);
    expect(signals).toHaveLength(3);
    expect((error as Error).message).toBe('tool "slow" timed out after 1s');
    expect(new Set(signals).size).toBe(3);
    expect(scopes.map((s) => s.instanceId.split(":").at(-1))).toEqual(["0", "1", "2"]);
  });

  /**
   * A person's stop must end the turn as cancelled, never come back to the
   * model as a tool that timed out, and must stop the retries too.
   */
  it("keeps a person's stop a cancel, not a timeout, and runs no retry after it", async () => {
    const person = new AbortController();
    const tool = makeTool("slow", (_args, toolCtx) => untilAborted(toolCtx.signal!));
    const { ctx } = scopedContext({ signal: person.signal });
    const execute = buildToolExecutor(tool, config({ timeoutMs: 60_000, retry: { maxAttempts: 3, baseDelayMs: 0 } }), ctx);
    const run = vi.spyOn(tool, "run");

    const settled = execute({}).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 10));
    person.abort();
    const error = await settled;

    expect(isAbortLike(error)).toBe(true);
    expect(String((error as Error).message)).not.toContain("timed out");
    expect(run).toHaveBeenCalledTimes(1);
  });

  /**
   * A tool that ignores its signal can't be ended from outside, but what it
   * returns after its limit must not reach the turn: the call already failed,
   * or a retry already answered it.
   */
  it("drops what a timed-out attempt returns late, and answers with the retry's result", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const tool = makeTool("deaf", async () => {
      calls += 1;
      if (calls === 1) {
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        return "late";
      }
      await new Promise((resolve) => setTimeout(resolve, 700));
      return "retried";
    });
    const { ctx } = scopedContext();
    const execute = buildToolExecutor(tool, config({ timeoutMs: 1_000, retry: { maxAttempts: 2, baseDelayMs: 0 } }), ctx);
    const alone = buildToolExecutor(makeTool("deaf-alone", async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      return "late";
    }), config({ timeoutMs: 1_000 }), scopedContext().ctx);

    const retried = execute({});
    const single = alone({}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(5_000);

    expect((await single as Error).message).toBe('tool "deaf-alone" timed out after 1s');
    await expect(retried).resolves.toEqual({ output: "retried" });
  });

  /** A limit on a call that answered must not stay armed: one leaked timer per tool call. */
  it("gives the status line back when the limit fires before the scope starts the tool", async () => {
    // A stateful tool's scope awaits its container item before it runs the
    // work. A limit that fires during that wait must not leave "Using x…"
    // held for the rest of the turn when the attempt starts late.
    let openScope!: () => void;
    const scopeReady = new Promise<void>((resolve) => (openScope = resolve));
    const { ctx } = scopedContext();
    const inner = ctx._withExecutionScope!;
    ctx._withExecutionScope = async (parent, execute, signalOverride, sideChainSignalOverride) => {
      await scopeReady;
      return inner(parent, execute, signalOverride, sideChainSignalOverride);
    };
    const statuses: string[] = [];
    ctx.emit = { ...ctx.emit, status: (text: string) => void statuses.push(text) } as BlockContext["emit"];
    const cfg = config({ timeoutMs: 50 });
    const tool = makeTool("slow", (_args, toolCtx) => untilAborted(toolCtx.signal!));
    const execute = buildToolExecutor(tool, cfg, ctx);

    await expect(execute({})).rejects.toThrow('tool "slow" timed out after');
    openScope();
    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(cfg.statusGuard.active).toBe(0);
    expect(statuses).not.toContain("Using slow…");
  });

  it("settles the attempt's scope at the limit when the tool ignores its signal", async () => {
    // The engine records a scope's failure and closes its trace row only when
    // the scoped work rejects, so the scope must end at the limit too.
    const { ctx } = scopedContext();
    const inner = ctx._withExecutionScope!;
    const scopeEnds: string[] = [];
    ctx._withExecutionScope = (parent, execute, signalOverride, sideChainSignalOverride) => {
      const run = inner(parent, execute, signalOverride, sideChainSignalOverride);
      run.then(() => scopeEnds.push("resolved"), (error: Error) => scopeEnds.push(`rejected: ${error.message}`));
      return run;
    };
    const tool = makeTool("deaf", () => new Promise(() => {}));
    const execute = buildToolExecutor(tool, config({ timeoutMs: 50 }), ctx);

    await expect(execute({})).rejects.toThrow('tool "deaf" timed out after');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(scopeEnds).toEqual(['rejected: tool "deaf" timed out after 0.05s']);
  });

  it("leaves no timer armed once the tool answers", async () => {
    vi.useFakeTimers();
    const tool = makeTool("quick", async () => "done");
    const execute = buildToolExecutor(tool, config({ timeoutMs: 60_000 }), scopedContext().ctx);

    await expect(execute({})).resolves.toEqual({ output: "done" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

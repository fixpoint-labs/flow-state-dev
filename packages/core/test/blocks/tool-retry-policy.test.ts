/**
 * A tool's retry policy must mean what the same `RetryPolicy` means on a
 * block or an action: an author who marks an error `retryable: false` gets
 * one attempt, a backoff is capped by default, and an aborted request stops
 * the retries instead of running them to exhaustion.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildToolExecutor, type ToolExecutorConfig } from "../../src/blocks/internal/tool-executor";
import { FlowError } from "../../src/errors/flow-error";
import type { RetryPolicy } from "../../src/types/block";
import { createMockContext } from "../helpers";

function makeTool(run: () => Promise<unknown>) {
  return {
    name: "flaky-tool",
    kind: "handler" as const,
    description: "a tool that fails",
    inputSchema: {},
    config: {},
    run,
    _substrate: { run },
  } as any;
}

function configWithRetry(retry: RetryPolicy): ToolExecutorConfig {
  return {
    flowTools: { defaults: { retry } } as ToolExecutorConfig["flowTools"],
    generatorBlockName: "gen",
    itemVisibility: undefined,
    agentName: undefined,
    statusGuard: { active: 0, saved: "" },
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("tool retry honours the shared retry policy", () => {
  it("runs a tool that throws a non-retryable FlowError once", async () => {
    const run = vi.fn(async () => {
      throw new FlowError("bad input, retrying cannot help", { retryable: false });
    });
    const execute = buildToolExecutor(
      makeTool(run),
      configWithRetry({ maxAttempts: 3, baseDelayMs: 0 }),
      createMockContext(),
    );

    await expect(execute({})).rejects.toThrow("bad input, retrying cannot help");
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("still retries a FlowError marked retryable", async () => {
    let attempts = 0;
    const run = vi.fn(async () => {
      attempts += 1;
      if (attempts < 3) throw new FlowError("transient", { retryable: true });
      return "ok";
    });
    const execute = buildToolExecutor(
      makeTool(run),
      configWithRetry({ maxAttempts: 3, baseDelayMs: 0 }),
      createMockContext(),
    );

    await expect(execute({})).resolves.toEqual({ output: "ok" });
    expect(run).toHaveBeenCalledTimes(3);
  });

  it("takes each default the generator's own flowTools leaves out from the running flow", async () => {
    const run = vi.fn(() => new Promise<never>(() => {}));
    const execute = buildToolExecutor(
      makeTool(run),
      configWithRetry({ maxAttempts: 1 }),
      createMockContext({ _flowToolDefaults: { timeoutMs: 5, retry: { maxAttempts: 3 } } } as never),
    );

    // The flow's timeout, and the generator's one attempt rather than the flow's three.
    await expect(execute({})).rejects.toThrow(/timed out/i);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("caps a tool's backoff at the default 5s when the policy sets no maxDelayMs", async () => {
    vi.useFakeTimers();
    const run = vi.fn(async () => {
      throw new Error("transient");
    });
    const execute = buildToolExecutor(
      makeTool(run),
      configWithRetry({ maxAttempts: 3, baseDelayMs: 4_000 }),
      createMockContext(),
    );

    const settled = execute({}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(4_000);
    expect(run).toHaveBeenCalledTimes(2);
    // Uncapped, the second backoff would be 8s; the default cap holds it to 5s.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(run).toHaveBeenCalledTimes(3);
    await expect(settled).resolves.toBeInstanceOf(Error);
  });

  it("stops retrying once the request's signal aborts during a backoff", async () => {
    const controller = new AbortController();
    const run = vi.fn(async () => {
      throw new Error("transient");
    });
    const execute = buildToolExecutor(
      makeTool(run),
      configWithRetry({ maxAttempts: 3, baseDelayMs: 1_000, maxDelayMs: 1_000 }),
      createMockContext({ signal: controller.signal }),
    );

    const pending = execute({});
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow();
    expect(run).toHaveBeenCalledTimes(1);
  });
});

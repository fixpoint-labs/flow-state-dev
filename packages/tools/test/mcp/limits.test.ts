/**
 * An MCP server that accepts a call and never answers, or never finishes
 * connecting, must not hold the turn: every call and every connect is bounded
 * by the server's `timeoutMs` (60s by default, `false` for none), on both
 * paths a call takes (an agent's tool block and `callTool`), and a person's
 * stop reaches the request. Scripted clients, no network.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowError, isAbortLike } from "@flow-state-dev/core";
import { runForTest } from "@flow-state-dev/testing";
import { createMcpManager } from "../../src/mcp/manager";
import type { AiSdkMcpTool, MCPClient, MCPServerConfig } from "../../src/mcp/types";

const server = (extra: Partial<MCPServerConfig> = {}): MCPServerConfig => ({
  name: "linear",
  transport: { type: "http", url: "https://mcp.example.test/mcp" },
  ...extra,
});

/** A tool that holds every call open until its signal aborts, and records the signals it was given. */
function hangingTool() {
  const signals: Array<AbortSignal | undefined> = [];
  const tool: AiSdkMcpTool = {
    inputSchema: { jsonSchema: { type: "object" } },
    execute: (_args, options) =>
      new Promise((_resolve, reject) => {
        signals.push(options?.abortSignal);
        options?.abortSignal?.addEventListener("abort", () => reject(options.abortSignal!.reason));
      }),
  };
  return { tool, signals };
}

const clientWith = (tools: Record<string, AiSdkMcpTool>) => async (): Promise<MCPClient> => ({
  tools: async () => tools,
  close: vi.fn().mockResolvedValue(undefined),
});

afterEach(() => {
  vi.useRealTimers();
});

describe("an MCP server's time limit", () => {
  it("ends a call through callTool at the server's limit, aborting the request and naming the tool and the limit", async () => {
    vi.useFakeTimers();
    const { tool, signals } = hangingTool();
    const manager = createMcpManager({ servers: [server({ timeoutMs: 2_000 })], _createClient: clientWith({ slow: tool }) });

    const settled = manager.callTool("mcp__linear__slow", {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(2_000);
    const error = await settled;

    expect((error as Error).message).toBe('tool "mcp__linear__slow" timed out after 2s');
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  /**
   * The tool block an agent uses must carry a person's stop to the server, as
   * `callTool` already did: otherwise a stopped turn leaves the request open
   * on the server until its limit.
   */
  it("hands a person's stop from the agent's tool block to the server's client, as a cancel", async () => {
    const { tool, signals } = hangingTool();
    const manager = createMcpManager({ servers: [server()], _createClient: clientWith({ slow: tool }) });
    const [block] = await manager.getTools();
    const person = new AbortController();

    const settled = runForTest(block!, {}, { signal: person.signal } as never).catch((error: unknown) => error);
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    person.abort();
    const error = await settled;

    expect(signals[0]?.aborted).toBe(true);
    expect(isAbortLike(error)).toBe(true);
  });

  /** A server whose config says nothing still can't hold a turn for ever: the MCP SDK's own 60s. */
  it("gives a server that sets no limit 60 seconds, and one that sets false none", async () => {
    vi.useFakeTimers();
    const unset = hangingTool();
    const off = hangingTool();
    const manager = createMcpManager({
      servers: [server(), server({ name: "local", timeoutMs: false })],
      _createClient: async (config) => clientWith({ slow: config.name === "linear" ? unset.tool : off.tool })(),
    });

    const bounded = manager.callTool("mcp__linear__slow", {}).catch((error: unknown) => error);
    let unbounded: unknown = "pending";
    void manager.callTool("mcp__local__slow", {}).then(
      (value) => (unbounded = value),
      (error: unknown) => (unbounded = error),
    );
    await vi.advanceTimersByTimeAsync(59_999);
    expect(unset.signals[0]?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(((await bounded) as Error).message).toBe('tool "mcp__linear__slow" timed out after 60s');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(unbounded).toBe("pending");
    expect(off.signals[0]).toBeUndefined();
  });

  /** The call may already have written on the server, so whether to try again is the model's call, not a retry policy's. */
  it("marks its own timeout as not retryable", async () => {
    vi.useFakeTimers();
    const { tool } = hangingTool();
    const manager = createMcpManager({ servers: [server({ timeoutMs: 1_000 })], _createClient: clientWith({ slow: tool }) });

    const settled = manager.callTool("mcp__linear__slow", {}).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await settled;

    expect(FlowError.isInstance(error)).toBe(true);
    expect((error as FlowError).retryable).toBe(false);
    expect((error as Error).message).toBe('tool "mcp__linear__slow" timed out after 1s');
  });

  /**
   * A hung `initialize` or `tools/list` used to hold every turn on the manager.
   * Past the limit the server is errored, as one that refused the connection
   * is, and the turn goes on with the others' tools.
   */
  it("marks a server errored when listing its tools outlasts the limit, and keeps the others' tools", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const closed = vi.fn().mockResolvedValue(undefined);
    const manager = createMcpManager({
      servers: [server({ name: "stuck", timeoutMs: 2_000 }), server({ name: "fine" })],
      _createClient: async (config) =>
        config.name === "stuck"
          ? { tools: () => new Promise<never>(() => {}), close: closed }
          : clientWith({ ok: hangingTool().tool })(),
    });

    const loaded = manager.getTools();
    await vi.advanceTimersByTimeAsync(2_000);
    const tools = await loaded;

    expect(tools.map((t) => t.name)).toEqual(["mcp__fine__ok"]);
    const stuck = manager.getCatalog().servers.find((s) => s.name === "stuck");
    expect(stuck?.status).toBe("errored");
    expect(stuck?.error).toContain("timed out after 2s");
    expect(closed).toHaveBeenCalled();
  });

  /** The same for a client that never finishes its handshake; one that arrives after the limit is closed, not leaked. */
  it("marks a server errored when connecting outlasts the limit, and closes a client that arrives late", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const closed = vi.fn().mockResolvedValue(undefined);
    const manager = createMcpManager({
      servers: [server({ timeoutMs: 2_000 })],
      _createClient: () =>
        new Promise<MCPClient>((resolve) =>
          setTimeout(() => resolve({ tools: async () => ({ ok: hangingTool().tool }), close: closed }), 5_000),
        ),
    });

    const loaded = manager.getTools();
    await vi.advanceTimersByTimeAsync(2_000);

    expect(await loaded).toEqual([]);
    expect(manager.getCatalog().servers[0]?.status).toBe("errored");
    expect(manager.getCatalog().servers[0]?.error).toContain("timed out after 2s");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(closed).toHaveBeenCalled();
  });
});

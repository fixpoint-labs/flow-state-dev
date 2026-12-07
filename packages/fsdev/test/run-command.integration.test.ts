import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createInMemoryBus, createInMemoryStores, type ChangeNotice } from "@flow-state-dev/engine/host";
import { executeRunCommand, type FlowRunResult, type FlowEvent } from "../src/commands/run";
import { discoverFlows, getSearchedDirs } from "../src/resolve-flow";
import { CliError } from "../src/resolve-block";
import { EXIT_DISCOVERY_ERROR, EXIT_INVALID_ARGS } from "../src/exit-codes";

const fixturesDir = resolve(import.meta.dirname, "fixtures");

// Capture stdout writes as NDJSON lines
let stdoutLines: string[];
let stderrLines: string[];
const originalStdoutWrite = process.stdout.write;
const originalStderrWrite = process.stderr.write;

beforeEach(() => {
  stdoutLines = [];
  stderrLines = [];
  process.stdout.write = vi.fn((chunk: any) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString();
    for (const line of text.split("\n")) {
      if (line.trim().length > 0) {
        stdoutLines.push(line);
      }
    }
    return true;
  }) as any;
  process.stderr.write = vi.fn((chunk: any) => {
    const text = typeof chunk === "string" ? chunk : chunk.toString();
    for (const line of text.split("\n")) {
      if (line.trim().length > 0) {
        stderrLines.push(line);
      }
    }
    return true;
  }) as any;
  process.exitCode = undefined;
});

afterEach(() => {
  process.stdout.write = originalStdoutWrite;
  process.stderr.write = originalStderrWrite;
  process.exitCode = undefined;
});

/** Parse all NDJSON lines from stdout into FlowEvent objects. */
function parsedEvents(): FlowEvent[] {
  return stdoutLines.map((line) => JSON.parse(line));
}

describe("fsdev run integration", () => {
  it("executes a handler flow with inline JSON input", async () => {
    const result = await executeRunCommand("echo", "respond", {
      input: '{"message": "hello"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(true);
    expect(result.flow.kind).toBe("echo");
    expect(result.flow.action).toBe("respond");
    expect(result.output).toEqual({ reply: "Echo: hello", source: "echo-flow" });
    expect(result.execution.durationMs).toBeGreaterThanOrEqual(0);
    expect(process.exitCode).toBe(0);
  });

  it("emits flow_complete NDJSON event on success", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "test"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    const events = parsedEvents();
    const completeEvent = events.find((e) => e.type === "flow_complete");
    expect(completeEvent).toBeDefined();
    expect(completeEvent!.type).toBe("flow_complete");
    expect((completeEvent as any).output).toEqual({ reply: "Echo: test", source: "echo-flow" });
    expect((completeEvent as any).durationMs).toBeGreaterThanOrEqual(0);
  });

  it("emits error NDJSON event on execution failure", async () => {
    const result = await executeRunCommand("throwing", "fail", {
      input: '{"message": "test"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.error!.message).toContain("Intentional test error from flow");
    expect(process.exitCode).toBe(1);

    const events = parsedEvents();
    const errorEvent = events.find((e) => e.type === "error");
    expect(errorEvent).toBeDefined();
  });

  // A run a request-end verdict failed after the action answered reports the
  // failure AND the answer: `output` is what the action returned, not null.
  it("reports the action's answer on a run a request-end verdict failed", async () => {
    const result = await executeRunCommand("throwing", "answerThenEndFails", {
      input: '{"message": "test"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(false);
    expect(result.error!.message).toContain("Intentional request-end verdict");
    expect(result.output).toEqual({ ok: false, error: "already settled" });
    expect(process.exitCode).toBe(1);
    expect(parsedEvents().find((e) => e.type === "error")).toBeDefined();
  });

  it("throws CliError for unknown flow kind", async () => {
    await expect(
      executeRunCommand("nonexistent", "action", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      }),
    ).rejects.toThrow(CliError);

    await expect(
      executeRunCommand("nonexistent", "action", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      }),
    ).rejects.toThrow(/Flow "nonexistent" not found/);
  });

  it("throws CliError for unknown action", async () => {
    await expect(
      executeRunCommand("echo", "nonexistent", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      }),
    ).rejects.toThrow(CliError);

    await expect(
      executeRunCommand("echo", "nonexistent", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      }),
    ).rejects.toThrow(/Action "nonexistent" not found/);
  });

  it("supports session reuse across invocations", async () => {
    const stores = createInMemoryStores();
    const sessionId = "test-session-reuse";

    // First invocation: counter starts at 0, increments to 1
    const result1 = await executeRunCommand("stateful", "increment", {
      input: '{"increment": 1}',
      session: sessionId,
      cwd: fixturesDir,
      stores,
    });

    expect(result1.success).toBe(true);
    expect(result1.output).toEqual({ count: 1 });

    // Second invocation: counter starts at 1, increments to 2
    const result2 = await executeRunCommand("stateful", "increment", {
      input: '{"increment": 1}',
      session: sessionId,
      cwd: fixturesDir,
      stores,
    });

    expect(result2.success).toBe(true);
    expect(result2.output).toEqual({ count: 2 });
  });

  it("reports durationMs and itemCount in execution metadata", async () => {
    const result = await executeRunCommand("echo", "respond", {
      input: '{"message": "timing"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(typeof result.execution.durationMs).toBe("number");
    expect(result.execution.durationMs).toBeGreaterThanOrEqual(0);
    expect(typeof result.execution.itemCount).toBe("number");
  });

  it("lists available flows in error message when flow not found", async () => {
    try {
      await executeRunCommand("nonexistent", "action", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      });
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      const message = (err as CliError).message;
      // The error should list discovered flow kinds
      expect(message).toContain("echo");
      expect(message).toContain("stateful");
      expect(message).toContain("throwing");
    }
  });

  it("lists available actions in error message when action not found", async () => {
    try {
      await executeRunCommand("echo", "nonexistent", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      });
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      const message = (err as CliError).message;
      expect(message).toContain("respond");
    }
  });
});

describe("monorepo flow discovery", () => {
  it("discovers flows from examples/*/src/flows/ in monorepo structure", async () => {
    const flows = await discoverFlows(fixturesDir);
    const kinds = flows.map((f) => f.kind);

    // Root-level flows (src/flows/ → fixtures/flows/)
    expect(kinds).toContain("echo");
    expect(kinds).toContain("stateful");
    expect(kinds).toContain("throwing");

    // Monorepo-scanned flow (examples/sample-app/src/flows/nested-flow/)
    expect(kinds).toContain("nested");
  });

  it("executes a monorepo-discovered flow via executeRunCommand", async () => {
    const result = await executeRunCommand("nested", "process", {
      input: '{"value": "from-monorepo"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(true);
    expect(result.flow.kind).toBe("nested");
    expect(result.flow.action).toBe("process");
    expect(result.output).toEqual({ result: "nested: from-monorepo" });
  });

  it("discovers flows from labs/*/src/flows/ in monorepo structure", async () => {
    const flows = await discoverFlows(fixturesDir);
    const kinds = flows.map((f) => f.kind);

    // Monorepo-scanned flow (labs/sample-lab/src/flows/labbed-flow/)
    expect(kinds).toContain("labbed");
  });

  it("includes labs/ directories in getSearchedDirs", () => {
    const searched = getSearchedDirs({ cwd: fixturesDir });
    expect(searched).toContain("labs/sample-lab/src/flows");
  });

  it("deduplicates flows by kind (first discovered wins)", async () => {
    const flows = await discoverFlows(fixturesDir);
    const kindCounts = new Map<string, number>();
    for (const flow of flows) {
      kindCounts.set(flow.kind, (kindCounts.get(flow.kind) ?? 0) + 1);
    }
    // Every kind should appear exactly once
    for (const [kind, count] of kindCounts) {
      expect(count, `kind "${kind}" should appear once`).toBe(1);
    }
  });
});

describe("--flow-dir explicit override", () => {
  it("restricts discovery to specified directories only", async () => {
    const flows = await discoverFlows({
      cwd: fixturesDir,
      flowDirs: ["examples/sample-app/src/flows"],
    });
    const kinds = flows.map((f) => f.kind);

    // Should find the nested flow from the explicit directory
    expect(kinds).toContain("nested");
    // Should NOT find root-level flows since we overrode discovery
    expect(kinds).not.toContain("echo");
    expect(kinds).not.toContain("stateful");
    expect(kinds).not.toContain("throwing");
  });

  it("supports multiple --flow-dir values", async () => {
    const flows = await discoverFlows({
      cwd: fixturesDir,
      flowDirs: ["flows", "examples/sample-app/src/flows"],
    });
    const kinds = flows.map((f) => f.kind);

    // Should find flows from both directories
    expect(kinds).toContain("echo");
    expect(kinds).toContain("nested");
  });

  it("passes --flow-dir through executeRunCommand", async () => {
    const result = await executeRunCommand("nested", "process", {
      input: '{"value": "explicit-dir"}',
      cwd: fixturesDir,
      flowDir: ["examples/sample-app/src/flows"],
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(true);
    expect(result.output).toEqual({ result: "nested: explicit-dir" });
  });

  it("shows --flow-dir paths in error message when flow not found", async () => {
    try {
      await executeRunCommand("nonexistent", "action", {
        input: '{}',
        cwd: fixturesDir,
        flowDir: ["custom/path"],
        stores: createInMemoryStores(),
      });
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      const message = (err as CliError).message;
      expect(message).toContain("custom/path");
    }
  });
});

describe("exit codes", () => {
  it("uses exit code 4 (discovery) when flow is not found", async () => {
    try {
      await executeRunCommand("nonexistent", "action", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      });
      expect.fail("Should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).exitCode).toBe(EXIT_DISCOVERY_ERROR);
    }
  });

  it("uses exit code 2 (input) when action is not found", async () => {
    try {
      await executeRunCommand("echo", "nonexistent", {
        input: '{}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      });
      expect.fail("Should have thrown");
    } catch (err) {
      expect(err).toBeInstanceOf(CliError);
      expect((err as CliError).exitCode).toBe(EXIT_INVALID_ARGS);
    }
  });

  it("uses exit code 0 on successful execution", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "hello"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(process.exitCode).toBe(0);
  });

  it("uses exit code 1 on execution error", async () => {
    await executeRunCommand("throwing", "fail", {
      input: '{"message": "test"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(process.exitCode).toBe(1);
  });
});

describe("stderr runtime logger", () => {
  it("emits [flow-state] action lifecycle events to stderr by default", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "logger-default"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    const startedLine = stderrLines.find((l) => l.startsWith("[flow-state] action execution started"));
    const completedLine = stderrLines.find((l) => l.startsWith("[flow-state] action execution completed"));
    expect(startedLine).toBeDefined();
    expect(completedLine).toBeDefined();
  });

  it("does not pollute stdout NDJSON with runtime log lines", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "stdout-clean"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    for (const line of stdoutLines) {
      expect(line.startsWith("[flow-state]")).toBe(false);
      // Every stdout line must be valid NDJSON
      expect(() => JSON.parse(line)).not.toThrow();
    }
  });

  it("--quiet suppresses all stderr runtime logs", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "quiet"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      quiet: true,
    });

    expect(stderrLines.filter((l) => l.startsWith("[flow-state]"))).toEqual([]);
  });

  it("--log-level warn drops info-level lifecycle events", async () => {
    await executeRunCommand("echo", "respond", {
      input: '{"message": "warn-only"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      logLevel: "warn",
    });

    expect(stderrLines.find((l) => l.startsWith("[flow-state] action execution started"))).toBeUndefined();
    expect(stderrLines.find((l) => l.startsWith("[flow-state] action execution completed"))).toBeUndefined();
  });

  it("rejects unknown --log-level values with EXIT_INVALID_ARGS", async () => {
    await expect(
      executeRunCommand("echo", "respond", {
        input: '{"message": "bad-level"}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
        logLevel: "trace" as any,
      }),
    ).rejects.toThrow(/Invalid --log-level/);
  });
});

describe("--capture", () => {
  let captureDir: string;

  beforeEach(() => {
    captureDir = mkdtempSync(join(tmpdir(), "fsdev-capture-"));
  });

  afterEach(() => {
    rmSync(captureDir, { recursive: true, force: true });
  });

  it("writes the structured run payload to the capture file", async () => {
    const capturePath = join(captureDir, "run.json");

    const result = await executeRunCommand("echo", "respond", {
      input: '{"message": "capture-me"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      capture: capturePath,
      quiet: true,
    });

    const payload = JSON.parse(readFileSync(capturePath, "utf-8"));
    expect(payload.command.flow).toBe("echo");
    expect(payload.command.action).toBe("respond");
    expect(payload.command.input).toEqual({ message: "capture-me" });
    expect(Array.isArray(payload.events)).toBe(true);
    expect(payload.events.find((e: FlowEvent) => e.type === "flow_complete")).toBeDefined();
    expect(payload.result.success).toBe(true);
    expect(payload.result.exitCode).toBe(0);
    expect(result.success).toBe(true);
  });

  it("captures item_updated and item_done events (trace lifecycle)", async () => {
    const capturePath = join(captureDir, "lifecycle.json");

    await executeRunCommand("echo", "respond", {
      input: '{"message": "lifecycle"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      capture: capturePath,
      quiet: true,
    });

    const payload = JSON.parse(readFileSync(capturePath, "utf-8"));
    const events = payload.events as FlowEvent[];

    const updated = events.filter((e) => e.type === "item_updated");
    expect(updated.length).toBeGreaterThan(0);
    for (const event of updated) {
      expect(typeof (event as any).itemId).toBe("string");
      expect((event as any).patch).toBeTypeOf("object");
    }

    const done = events.filter((e) => e.type === "item_done");
    expect(done.length).toBeGreaterThan(0);
    for (const event of done) {
      expect((event as any).item).toBeTypeOf("object");
      expect(typeof (event as any).item.id).toBe("string");
    }

    // item.done carries the finalized item, so patches (e.g. a generator's
    // modelUsage) applied after item.added are observable in the capture.
    const addedIds = events
      .filter((e) => e.type === "item_added")
      .map((e) => (e as any).item.id);
    expect(addedIds).toContain((done[0] as any).item.id);
  });

  it("captures error events when the flow fails", async () => {
    const capturePath = join(captureDir, "fail.json");

    await executeRunCommand("throwing", "fail", {
      input: '{"message": "boom"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      capture: capturePath,
      quiet: true,
    });

    const payload = JSON.parse(readFileSync(capturePath, "utf-8"));
    expect(payload.result.success).toBe(false);
    expect(payload.result.exitCode).toBe(1);
    expect(payload.events.find((e: FlowEvent) => e.type === "error")).toBeDefined();
  });

  it("creates parent directories when --capture path is nested", async () => {
    const capturePath = join(captureDir, "nested", "subdir", "run.json");

    await executeRunCommand("echo", "respond", {
      input: '{"message": "deep"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      capture: capturePath,
      quiet: true,
    });

    const payload = JSON.parse(readFileSync(capturePath, "utf-8"));
    expect(payload.command.flow).toBe("echo");
  });

  it("still emits NDJSON to stdout when --capture is set (additive)", async () => {
    const capturePath = join(captureDir, "additive.json");

    await executeRunCommand("echo", "respond", {
      input: '{"message": "both"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
      capture: capturePath,
      quiet: true,
    });

    const events = stdoutLines.map((line) => JSON.parse(line));
    expect(events.find((e) => e.type === "flow_complete")).toBeDefined();
  });
});

describe("seed state", () => {
  it("seeds session state with inline JSON via --seed-session", async () => {
    const stores = createInMemoryStores();

    const result = await executeRunCommand("stateful", "increment", {
      input: '{"increment": 1}',
      seedSession: '{"count": 10}',
      cwd: fixturesDir,
      stores,
    });

    expect(result.success).toBe(true);
    // Should start from seeded value 10 and increment by 1
    expect(result.output).toEqual({ count: 11 });
  });

  it("tells a view that read the session's state when it seeds an existing session", async () => {
    // A view that read a session's state hears only its `state` notices. The seed writes the state
    // outside any run, so the store write's own `run` notice is not one it hears.
    const bus = createInMemoryBus();
    const stores = { ...createInMemoryStores(), bus };
    const sessionId = "seeded-under-a-view";
    await executeRunCommand("echo", "respond", { input: '{"message": "first"}', session: sessionId, cwd: fixturesDir, stores, quiet: true });
    const heard: ChangeNotice[] = [];
    bus.subscribe({ scope: "session", id: sessionId, tenantId: "" }, (notice) => heard.push(notice));

    const result = await executeRunCommand("echo", "respond", {
      input: '{"message": "second"}',
      session: sessionId,
      seedSession: '{"seeded": true}',
      cwd: fixturesDir,
      stores,
      quiet: true,
    });

    expect(result.success).toBe(true);
    expect((await stores.session.get(sessionId))?.state).toMatchObject({ seeded: true });
    // What a state read hears on the session's topic: a `state` notice.
    expect(heard.filter((notice) => notice.kind === "state" && notice.topic.resource === undefined)).not.toEqual([]);
  });

  it("seeds session state from file via --seed-session", async () => {
    const stores = createInMemoryStores();
    const seedFile = resolve(fixturesDir, "seed-session.json");

    const result = await executeRunCommand("stateful", "increment", {
      input: '{"increment": 1}',
      seedSession: seedFile,
      cwd: fixturesDir,
      stores,
    });

    expect(result.success).toBe(true);
    expect(result.output).toEqual({ count: 6 });
  });

  it("throws CliError for invalid seed JSON", async () => {
    await expect(
      executeRunCommand("stateful", "increment", {
        input: '{"increment": 1}',
        seedSession: '{invalid json}',
        cwd: fixturesDir,
        stores: createInMemoryStores(),
      }),
    ).rejects.toThrow(CliError);
  });
});

describe("--seed-session, on a flow that checks its session creates", () => {
  const seeded = (workerId: string, extra: Record<string, unknown> = {}) => JSON.stringify({ workerId, ...extra });

  it("creates a new session through the flow's check, with the state the schema parsed", async () => {
    const stores = createInMemoryStores();
    const result = await executeRunCommand("bound", "who", {
      input: "{}",
      session: "w-1",
      seedSession: seeded("ok-researcher"),
      cwd: fixturesDir,
      stores,
      quiet: true,
    });
    expect(result.success).toBe(true);
    expect(result.output).toEqual({ workerId: "ok-researcher" });
    expect((await stores.session.get("w-1"))?.state).toEqual({ workerId: "ok-researcher", granted: [] });
  });

  it("refuses a new session without the state the flow needs, and writes nothing", async () => {
    const stores = createInMemoryStores();
    const run = executeRunCommand("bound", "who", { input: "{}", session: "w-2", cwd: fixturesDir, stores, quiet: true });
    await expect(run).rejects.toThrow(/workerId[\s\S]*Pass the session's initial state with --seed-session\./);
    await expect(run).rejects.toMatchObject({ exitCode: EXIT_INVALID_ARGS });
    expect(await stores.session.get("w-2")).toBeUndefined();
  });

  it("runs again on an existing session with no seed, or the same readonly value", async () => {
    const stores = createInMemoryStores();
    const first = { input: "{}", session: "w-6", seedSession: seeded("ok-a"), cwd: fixturesDir, stores, quiet: true };
    await executeRunCommand("bound", "who", first);
    expect((await executeRunCommand("bound", "who", first)).output).toEqual({ workerId: "ok-a" });
    const bare = await executeRunCommand("bound", "who", { input: "{}", session: "w-6", cwd: fixturesDir, stores, quiet: true });
    expect(bare.output).toEqual({ workerId: "ok-a" });
  });

  it("checks a session another run created first: two runs with two workers, one runs", async () => {
    const stores = createInMemoryStores();
    const run = (workerId: string) =>
      executeRunCommand("bound", "who", {
        input: "{}", session: "w-race", seedSession: seeded(workerId), cwd: fixturesDir, stores, quiet: true,
      });
    const results = await Promise.allSettled([run("ok-a"), run("ok-b")]);
    const ran = results.filter((r) => r.status === "fulfilled");
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(ran).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(String(refused[0]!.reason)).toMatch(/readonly/);
    const stored = (await stores.session.get("w-race"))?.state.workerId;
    expect((ran[0] as PromiseFulfilledResult<{ output: unknown }>).value.output).toEqual({ workerId: stored });
  });

  it("refuses a seed that changes a readonly field on an existing session, which keeps it", async () => {
    const stores = createInMemoryStores();
    await executeRunCommand("bound", "who", {
      input: "{}", session: "w-3", seedSession: seeded("ok-a"), cwd: fixturesDir, stores, quiet: true,
    });
    await expect(
      executeRunCommand("bound", "who", {
        input: "{}", session: "w-3", seedSession: seeded("ok-b"), cwd: fixturesDir, stores, quiet: true,
      }),
    ).rejects.toThrow(/readonly/);
    expect((await stores.session.get("w-3"))?.state.workerId).toBe("ok-a");
  });

  it("refuses a seeded server-owned field, new session or existing", async () => {
    const stores = createInMemoryStores();
    await expect(
      executeRunCommand("bound", "who", {
        input: "{}", session: "w-4", seedSession: seeded("ok-a", { granted: ["x"] }), cwd: fixturesDir, stores, quiet: true,
      }),
    ).rejects.toThrow(/"granted"/);
    expect(await stores.session.get("w-4")).toBeUndefined();

    await executeRunCommand("bound", "who", {
      input: "{}", session: "w-5", seedSession: seeded("ok-a", { note: "hi" }), cwd: fixturesDir, stores, quiet: true,
    });
    await expect(
      executeRunCommand("bound", "who", {
        input: "{}", session: "w-5", seedSession: '{"granted": ["x"]}', cwd: fixturesDir, stores, quiet: true,
      }),
    ).rejects.toThrow(/"granted"/);
    expect((await stores.session.get("w-5"))?.state).toEqual({ workerId: "ok-a", note: "hi", granted: [] });
  });
});

const appConfigDir = resolve(import.meta.dirname, "fixtures-config", "app");

interface ConfigStashes {
  __fsdevModelCalls: string[];
  __fsdevTestStores?: { session: { get: (id: string) => Promise<unknown> } };
}

describe("fsdev run with fsdev.config.ts", () => {
  it("executes the flow from the config's registry and resolves models through the config resolver", async () => {
    const result = await executeRunCommand("gen", "respond", {
      input: '{"message": "hi"}',
      cwd: appConfigDir,
      session: "cfg-sess",
    });

    expect(result.success).toBe(true);
    const stashes = globalThis as unknown as ConfigStashes;
    // The config's resolver was used (the generator's configured model id flows
    // through it), not a CLI-default resolver.
    expect(stashes.__fsdevModelCalls).toContain("config/default-model");
    // stdout stays NDJSON-pure: loading the config (which logs its active
    // profile) must not leak a non-JSON line onto stdout.
    expect(() => parsedEvents()).not.toThrow();
    expect(parsedEvents().some((e) => e.type === "flow_complete")).toBe(true);
  });

  it("writes through the config's store instances", async () => {
    await executeRunCommand("gen", "respond", {
      input: '{"message": "hi"}',
      cwd: appConfigDir,
      session: "shared-sess",
    });

    const stashes = globalThis as unknown as ConfigStashes;
    expect(stashes.__fsdevTestStores).toBeDefined();
    // The run's session landed in the registry the config's adapter resolved —
    // the in-miniature form of "CLI runs appear in the app's .fsdev/data".
    const persisted = await stashes.__fsdevTestStores!.session.get("shared-sess");
    expect(persisted).toBeDefined();
  });

  it("routes --model through the config's resolver", async () => {
    await executeRunCommand("gen", "respond", {
      input: '{"message": "hi"}',
      cwd: appConfigDir,
      model: "forced/model",
      session: "model-sess",
    });

    const stashes = globalThis as unknown as ConfigStashes;
    expect(stashes.__fsdevModelCalls).toContain("forced/model");
  });

  it("rejects --flow-dir together with a config", async () => {
    await expect(
      executeRunCommand("gen", "respond", {
        input: '{"message": "hi"}',
        cwd: appConfigDir,
        flowDir: ["./flows"],
      }),
    ).rejects.toMatchObject({ exitCode: EXIT_INVALID_ARGS });
  });

  it("reports a flow missing from the config registry", async () => {
    const err = await executeRunCommand("nope", "respond", {
      input: "{}",
      cwd: appConfigDir,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err.exitCode).toBe(EXIT_DISCOVERY_ERROR);
    expect(err.message).toContain("in fsdev config");
  });

  it("--no-config bypasses a present config and falls back to discovery", async () => {
    const err = await executeRunCommand("gen", "respond", {
      input: '{"message": "hi"}',
      cwd: appConfigDir,
      config: false,
    }).catch((e) => e);
    expect(err).toBeInstanceOf(CliError);
    expect(err.exitCode).toBe(EXIT_DISCOVERY_ERROR);
    // The discovery-path "not found" error names searched dirs; the config-path
    // error does not. Seeing "Searched:" proves the config was bypassed.
    expect(err.message).toContain("Searched:");
  });

  it("runs the same config twice in one process (cache-busting guards dispose)", async () => {
    const first = await executeRunCommand("gen", "respond", {
      input: '{"message": "one"}',
      cwd: appConfigDir,
      session: "twice-1",
    });
    const second = await executeRunCommand("gen", "respond", {
      input: '{"message": "two"}',
      cwd: appConfigDir,
      session: "twice-2",
    });
    expect(first.success).toBe(true);
    expect(second.success).toBe(true);
  });
});

// An adopter who puts createFlowState in lib/flowstate.ts (where the quick
// start once put it) gets a discovery run: fsdev reads only fsdev.config.*, so
// the app's intents are never seen. Core's error then says to set the model
// "where the app creates its FlowState", which is the place they already set
// it. The hint has to name the file fsdev actually reads.
describe("fsdev run — intent/* with no fsdev.config.*", () => {
  const noConfigDir = resolve(import.meta.dirname, "fixtures-intent-no-config");

  it("says no fsdev.config.* was found and that the file creating the FlowState is not read", async () => {
    const result = await executeRunCommand("intent-chat", "chat", {
      input: '{"message": "hi"}',
      cwd: noConfigDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain('No model is configured for "intent/chat"');
    const stderr = stderrLines.join("\n");
    expect(stderr).toContain(
      `no fsdev.config.* found in ${noConfigDir}; the file that calls createFlowState is not read`,
    );
    expect(stderr).toContain("fsdev.config.ts, fsdev.config.mts, fsdev.config.js, fsdev.config.mjs");
  });

  it("--quiet suppresses the hint", async () => {
    const result = await executeRunCommand("intent-chat", "chat", {
      input: '{"message": "hi"}',
      cwd: noConfigDir,
      stores: createInMemoryStores(),
      quiet: true,
    });

    expect(result.success).toBe(false);
    expect(stderrLines.join("\n")).not.toContain("no fsdev.config.* found");
  });

  // --no-config also yields a discovery run, but the search never ran: a config
  // may well be there, skipped on purpose, so "none found" would be false.
  it("stays quiet when --no-config skipped a config that is present", async () => {
    const skippedDir = resolve(import.meta.dirname, "fixtures-intent-skipped-config");
    const result = await executeRunCommand("intent-chat", "chat", {
      input: '{"message": "hi"}',
      cwd: skippedDir,
      stores: createInMemoryStores(),
      config: false,
    });

    expect(result.success).toBe(false);
    expect(result.error?.message).toContain('No model is configured for "intent/chat"');
    expect(stderrLines.join("\n")).not.toContain("no fsdev.config.* found");
  });

  it("stays quiet for a discovery run that failed for any other reason", async () => {
    const result = await executeRunCommand("throwing", "fail", {
      input: '{"message": "test"}',
      cwd: fixturesDir,
      stores: createInMemoryStores(),
    });

    expect(result.success).toBe(false);
    expect(stderrLines.join("\n")).not.toContain("no fsdev.config.* found");
  });
});

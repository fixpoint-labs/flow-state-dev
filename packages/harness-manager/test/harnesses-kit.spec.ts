/**
 * The harness kit: an app lists `harnesses({ workspace })` beside workforce
 * and fills its `harnesses` slot with harness values. It gets one coding
 * worker flow, `coder`, every coding worker runs on, and a readiness view
 * with one row per harness filled, with no host-side coding flow, readiness
 * map or readiness flow.
 *
 * Graded on what the running app serves and refuses.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handler } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import { scriptedHarness } from "../src/scripted-harness";
import { codingDrainBudgetMs, harnesses } from "../src/kit";
import { z } from "zod";
import { workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tree(files: Record<string, string>): string {
  const dir = join(mkdtempSync(join(tmpdir(), "fsd-harness-kit-")), "workforce");
  dirs.push(dirname(dir));
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;
const TEAM = {
  "teams/core/workers/lead/WORKER.md": worker("Lead", ""),
  "teams/core/workers/codex/WORKER.md": worker("Codex", "flow: coder\nharness: codex\n"),
};

/** A harness whose run is never started here: what a test of the install needs. */
const harness = (id: string, ready: boolean): Harness => ({
  id,
  label: id.toUpperCase(),
  agent: scriptedHarness({ stepEveryMs: 1 }).slot,
  readiness: async () => (ready ? { ready: true } : { ready: false, reason: `${id} is signed out`, remedy: `sign ${id} in` }),
  pass: [],
});

/** A Claude Code harness whose check answers only when aborted, so only a stop ends it; counts its checks. */
function stopOnlyHarness() {
  const counts = { started: 0, ended: 0 };
  const slow: Harness = {
    ...harness("claude-code", true),
    readiness: ({ signal } = {}) =>
      new Promise((resolve) => {
        counts.started += 1;
        signal?.addEventListener("abort", () => {
          counts.ended += 1;
          resolve({ ready: false, reason: "stopped", unanswered: true });
        });
      }),
  };
  return { slow, counts };
}

const workspace = localWorkspaceHost({ root: join(tmpdir(), "fsd-harness-kit-runs"), remotes: { allow: [] }, source: () => ({ kind: "repo", repo: tmpdir() }) });

function start(kits: Parameters<typeof createFlowState>[0]["kits"], fill: Record<string, unknown>, tree?: string): FlowState {
  const state = createFlowState({ kits, ...(tree === undefined ? {} : { folders: workforceFolders(tree) }), fill, stores: { default: { primary: inMemoryStores() } } });
  states.push(state);
  return state;
}

/** The readiness view's rows, read as a client reads it: through the router, with no session. */
async function readinessEntries(state: FlowState, input: { refresh?: boolean } = {}): Promise<Array<{ harness: string; label: string; ready: boolean }>> {
  const router = await state.getRouter();
  const path = ["harnesses", "views", "readiness"];
  const res = await router.POST(
    new Request(`http://localhost/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "alice", input }),
    }),
    { params: { path } },
  );
  expect(res.status, await res.clone().text()).toBe(200);
  return ((await res.json()) as { output: Array<{ harness: string; label: string; ready: boolean }> }).output;
}

describe("the harness kit", () => {
  it("serves one coding worker flow and a readiness view with one row per harness filled", async () => {
    const directory = tree(TEAM);
    const state = start([harnesses({ workspace }), workforce()], {
      [harnesses.slots.harnesses]: [harness("codex", true), harness("cursor", false)],
    }, directory);
    await state.ready();
    expect([...state.meta.flowKeys].sort()).toEqual(["agent", "coder", "harnesses", "workforce-roster"]);
    const entries = await readinessEntries(state);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.map((entry) => [entry.harness, entry.label, entry.ready])).toEqual([
      ["codex", "CODEX", true],
      ["cursor", "CURSOR", false],
    ]);
  });

  it("refuses a coding worker at hire when the kit's coding flow is switched off", async () => {
    const directory = tree(TEAM);
    const state = start([harnesses({ workspace }).without(workforce.slots.workerFlows, "coder"), workforce()], {
      [harnesses.slots.harnesses]: [harness("codex", true)],
    }, directory);
    const refused = await state.ready().then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain("codex");
    expect(refused).toContain("flow");
  });

  it("refuses to start with a harness that keeps session state beneath the task entry, naming the entry", async () => {
    // The claim gate shares a task's child session between tasks: a block below `work` that authors
    // session state would corrupt another's with no error, so the app is refused before anything runs.
    const attached: Harness = {
      ...harness("codex", true),
      agent: () =>
        handler({
          name: "attached-harness",
          inputSchema: harnessRunInputSchema,
          outputSchema: harnessRunHandleSchema,
          sessionStateSchema: z.object({ turns: z.number().default(0) }),
          execute: async () => {
            throw new Error("never runs");
          },
        }) as never,
    };
    const state = start([harnesses({ workspace }), workforce()], { [harnesses.slots.harnesses]: [attached] }, tree(TEAM));
    const refused = await state.ready().then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toMatch(/task entry "onTaskReceived".*sessionStateSchema/);
  });

  it("refuses a worker that names a harness nobody filled", async () => {
    const directory = tree(TEAM);
    const state = start([harnesses({ workspace }), workforce()], {
      [harnesses.slots.harnesses]: [harness("cursor", true)],
    }, directory);
    const refused = await state.ready().then(
      () => "started",
      (error: Error) => error.message,
    );
    expect(refused).toContain("codex");
    // Refused for the harness it names, not for a missing flow: the kit's `coder` is there.
    expect(refused).toMatch(/harness/);
    expect(refused).not.toMatch(/names no flow/);
  });

  /** Start an app whose one coding worker's file carries `lines`, over `filled`: "started", or why it wouldn't. */
  const startWith = (lines: string, filled: Harness[]) => {
    const state = start([harnesses({ workspace }), workforce()], { [harnesses.slots.harnesses]: filled }, tree({ "teams/core/workers/coder/WORKER.md": worker("Coder", `flow: coder\n${lines}`) }));
    return state.ready().then(
      () => "started",
      (error: Error) => error.message,
    );
  };

  // With two agents installed, a coder that names none would run whichever the app happened to pick.
  it("refuses a coding worker that names no harness when several are filled, naming the setting and the choices, and takes it when one is", async () => {
    const refused = await startWith("", [harness("codex", true), harness("cursor", true)]);
    expect(refused).toMatch(/core\.coder.*"harness": name the coding agent this worker runs in `harness:`, one of codex, cursor/s);
    expect(await startWith("", [harness("codex", true)])).toBe("started");
  });

  // A lock that held only the harness says what `harness:` now does alone; one that held a mode or a
  // model promised something no setting keeps now, so it is never dropped untold.
  it("takes no `lock`: a file naming one is refused, and a stored one is dropped only when it held the harness alone", async () => {
    expect(await startWith("harness: codex\nlock:\n  mode: default\n", [harness("codex", true)])).toMatch(/lock/);
    const flow = harnesses({ workspace }).definition.contributes!({ config: { workspace }, slots: { harnesses: { codex: harness("codex", true) } } } as never) as Record<string, any>;
    const [lock] = flow[workforce.slots.workerFlows as never].coder.retiredSettings;
    expect(lock.name).toBe("lock");
    expect(lock.drops({ harness: "codex" })).toBe(true);
    expect(lock.drops({ harness: "codex", mode: "default" })).toBe(false);
    expect(lock.drops({ model: "gpt-6" })).toBe(false);
  });

  it("with logReadiness, logs each harness's entry at start, with what to do for one that can't run", async () => {
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void logged.push(String(line)));
    try {
      const state = start([harnesses({ workspace, logReadiness: true }), workforce()], {
        [harnesses.slots.harnesses]: [harness("codex", true), harness("cursor", false)],
      }, tree(TEAM));
      await state.ready();
      await vi.waitFor(() => expect(logged.some((line) => line.includes("CURSOR"))).toBe(true));
    } finally {
      spy.mockRestore();
    }
    const table = logged.find((line) => line.includes("CURSOR"))!;
    expect(table).toContain("CODEX");
    expect(table).toContain("sign cursor in");
  });

  // A real check starts a process (Claude Code's writes under `$HOME`). Stopping the app must end
  // it, or it outlives the host: a stray process, and writes into a folder the host is done with.
  it("with logReadiness, stopping the app ends the start check before dispose() returns", async () => {
    const { slow, counts } = stopOnlyHarness();
    const logged: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((line: unknown) => void logged.push(String(line)));
    try {
      const state = start([harnesses({ workspace, logReadiness: true }), workforce()], { [harnesses.slots.harnesses]: [slow] }, tree({ "teams/core/workers/lead/WORKER.md": worker("Lead", "") }));
      await state.ready();
      await state.dispose();
      expect(counts.ended).toBe(1);
      // A stopped app logs no table: it got no answer to give.
      expect(logged.some((line) => line.includes("CLAUDE-CODE"))).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  // The same stop reaches a check a reader of the readiness view started: whichever read starts a
  // check, the app's stop ends it, so a check the screen asked for can't outlive the host either.
  for (const logReadiness of [false, true]) {
    it(`stopping the app ends a check the readiness view started (logReadiness: ${logReadiness})`, async () => {
      const { slow, counts } = stopOnlyHarness();
      const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);
      try {
        const state = start([harnesses({ workspace, logReadiness }), workforce()], { [harnesses.slots.harnesses]: [slow] }, tree({ "teams/core/workers/lead/WORKER.md": worker("Lead", "") }));
        await state.ready();
        // With no start check, the view's refresh starts the check; with one, it joins it. Either way one stop ends it.
        void readinessEntries(state, { refresh: true }).catch(() => undefined);
        await vi.waitFor(() => expect(counts.started).toBe(1));
        await state.dispose();
        expect(counts.ended).toBe(counts.started);
      } finally {
        spy.mockRestore();
      }
    });
  }
});

// FIX-3258: an app with coding off installs the kit with no workspace. Every task card reads the
// coding board, so the board stays; every coding piece the kit adds goes. A plugin can fill the
// harnesses slot, so a filled slot doesn't bring coding back.
describe("the harness kit with no workspace", () => {
  const LEAD_ONLY = { "teams/core/workers/lead/WORKER.md": worker("Lead", "") };

  it("serves the coding board alone: no coding flow, readiness view or readiness context", async () => {
    const kit = harnesses({ logReadiness: true });
    const { slow, counts } = stopOnlyHarness();
    const state = start([kit, workforce()], { [harnesses.slots.harnesses]: [slow] }, tree(LEAD_ONLY));
    await state.ready();
    expect([...state.meta.flowKeys].sort()).toEqual(["agent", "harnesses", "workforce-roster"]);
    // What it adds to workforce: the board's flow, nothing else (no `uses`, no session fields, no worker flow).
    const added = kit.definition.contributes!({ config: kit.config, slots: { harnesses: { [slow.id]: slow } } } as never);
    expect(Object.keys(added)).toEqual([workforce.slots.flows]);

    const router = await state.getRouter();
    const post = async (path: string[], body: unknown) => {
      const res = await router.POST(
        new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
        { params: { path } },
      );
      return { status: res.status, body: (await res.json()) as any };
    };
    const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const conversation = created.body.session.id as string;
    const board = await post(["harnesses", "views", "codingBoard"], { userId: "alice", input: { sessionId: conversation } });
    expect(board.status, JSON.stringify(board.body)).toBe(200);
    expect(board.body.output).toEqual([]);
    expect((await post(["harnesses", "views", "readiness"], { userId: "alice", input: {} })).status).not.toBe(200);
    // No readiness check started, logReadiness or not.
    await state.dispose();
    expect(counts.started).toBe(0);
  });

  it("takes an empty harnesses slot", async () => {
    const state = start([harnesses({}), workforce()], {}, tree(LEAD_ONLY));
    await state.ready();
    expect([...state.meta.flowKeys]).toContain("harnesses");
  });
});

// FIX-2794.
describe("the harness kit's cap on run time", () => {
  it("takes runTimeoutMs: 0, which turns the cap off", async () => {
    const directory = tree(TEAM);
    const state = start([harnesses({ workspace, runTimeoutMs: 0 }), workforce()], {
      [harnesses.slots.harnesses]: [harness("codex", true)],
    }, directory);
    await state.ready();
    expect([...state.meta.flowKeys]).toContain("coder");
  });

  // The default cap stops a looping run; it is not a wait to hold a host's
  // shutdown for. A shutdown gives a run with the default cap, or none, the
  // same 20 minutes, and waits out a cap the host named.
  it("sizes a shutdown from a cap the host named, not from the 4-hour default", () => {
    const byDefault = codingDrainBudgetMs({});
    expect(codingDrainBudgetMs({ runTimeoutMs: 0 })).toBe(byDefault);
    expect(codingDrainBudgetMs({ runTimeoutMs: 20 * 60_000 })).toBe(byDefault);
    expect(byDefault).toBeLessThan(4 * 60 * 60_000);
    expect(codingDrainBudgetMs({ runTimeoutMs: 6 * 60 * 60_000 })).toBeGreaterThan(6 * 60 * 60_000);
  });

  // A host that names screenshots waits for their capture on every run; one that names none pays nothing.
  it("reserves the screenshots' time only on a host that names them", () => {
    const checks = { commands: ["pnpm test"] };
    const shots = { commands: [{ command: "pnpm screenshots", paths: ["web/**"] }], timeoutMs: 5 * 60_000 };
    expect(codingDrainBudgetMs({ checks, screenshots: shots })).toBeGreaterThan(codingDrainBudgetMs({ checks }));
    expect(codingDrainBudgetMs({ checks, screenshots: { commands: [] } })).toBe(codingDrainBudgetMs({ checks }));
    expect(() => harnesses({ workspace, screenshots: { commands: [{ command: "pnpm screenshots" }] } as never })).toThrow(/screenshots/);
  });
});

// FIX-2857.
describe("the harness kit's branch prefix", () => {
  it("takes an app's own prefix", async () => {
    const state = start([harnesses({ workspace, branchPrefix: "workstation/" }), workforce()], {
      [harnesses.slots.harnesses]: [harness("codex", true)],
    }, tree(TEAM));
    await state.ready();
    expect([...state.meta.flowKeys]).toContain("coder");
  });

  it("refuses one that can't lead a branch, at the kit's config", () => {
    expect(() => harnesses({ workspace, branchPrefix: "Workstation" })).toThrow(/branchPrefix/);
  });
});

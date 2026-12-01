// FIX-2878 D1, D2.
/**
 * A coding task runs on the settings its first claim froze, for its whole life.
 *
 * Why it matters: the server writes a task's harness at filing so that text a
 * model read can't pick its coder. That only holds if the run then starts on
 * that harness, and keeps to it: a retry or a line typed in its session that
 * re-read the worker's file could land on another vendor, lose its session,
 * or resume a session another harness made.
 *
 * - **D2's guarantee.** A no-pick filing to a worker whose `harness:` names
 *   another harness runs on the filled default.
 * - **The freeze (D1).** The first claim writes the run settings on the run
 *   record; a retry runs them, whatever the task's input says by then.
 * - **A run from before the freeze (D2).** A record that froze nothing and
 *   holds a session starts fresh at its next claim, once; a finished one's
 *   door talk is refused by name.
 *
 * Graded on which scripted harness ran, the session each run was offered, and
 * the run record the manager wrote, through the router a client files with.
 */
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/** Run-record reads made from the plan-run question (`isPlanRun`), counted by the call's stack. */
const recordReads = vi.hoisted(() => ({ forPlanCheck: 0 }));
vi.mock("../src/run-record", async (importOriginal) => {
  const real = await importOriginal<typeof import("../src/run-record")>();
  return {
    ...real,
    readRunRecord: (...args: Parameters<typeof real.readRunRecord>) => {
      if ((new Error().stack ?? "").includes("isPlanRun")) recordReads.forPlanCheck += 1;
      return real.readRunRecord(...args);
    },
  };
});
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { Harness } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { CompletionRunContext, PromptRunContext } from "../src/manager";
import { harnessStub, type HarnessStubOptions } from "../src/harness-stub";
import { harnesses } from "../src/kit";
import { seedRepo } from "./fixtures";
import { askMarkerPath } from "../src/ask";
import type { WorkspaceHost } from "@flow-state-dev/workspace";

/** `host`, whose first provision makes the checkout and then fails, as a setup that runs out of time does. */
function failingOnce(host: WorkspaceHost, fail: boolean): WorkspaceHost {
  if (!fail) return host;
  let failed = false;
  return Object.assign(Object.create(host) as WorkspaceHost, {
    provision: async (...args: Parameters<WorkspaceHost["provision"]>) => {
      const place = await host.provision(...args);
      if (failed) return place;
      failed = true;
      throw new Error("the worktree's setup ran out of time");
    },
  });
}

/** A setup command that writes `files` (path to content) in the checkout, as an install leaves dependencies and a `.env`. */
const writes = (files: Record<string, string>): [string, ...string[]] => [
  process.execPath,
  "-e",
  `const fs=require("fs"),p=require("path");for(const [f,c] of Object.entries(${JSON.stringify(files)})){fs.mkdirSync(p.dirname(f),{recursive:true});fs.writeFileSync(f,c)}`,
];

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;
const brief = (text: string) => (_run: PromptRunContext) => text;
const finished = (run: CompletionRunContext) => run.stopReport === "finished";
const FINISHED = ["completed", "errored", "failed", "cancelled"];
type Stored = { id: string; status: string; error?: string; input?: Record<string, unknown>; metadata?: Record<string, unknown>; run?: { sessionId?: string } };

/**
 * An app on two scripted harnesses, `codex` the kit's default, whose one coder's own `harness:` is
 * `cursor`: Lead files to it.
 */
async function boot(
  stubs: { codex?: HarnessStubOptions; cursor?: HarnessStubOptions } = {},
  kitModeOnly = false,
  models: { codex?: Partial<Harness> & { leaks?: true } } = {},
  /** The app started again over an earlier one's stores, folders and conversation, as after a redeploy. */
  restart?: { root: string; primary: ReturnType<typeof inMemoryStores>; conversation: string },
  /** What the repository ignores beside the fixture's rules, and a setup command the host runs in each checkout it makes. */
  repository: { ignore?: string; setup?: readonly [string, ...string[]]; failFirstProvision?: true } = {},
) {
  const root = restart?.root ?? mkdtempSync(join(tmpdir(), "fsd-run-settings-"));
  const repo = join(root, "repo");
  const directory = join(root, "team");
  if (restart === undefined) {
    dirs.push(root);
    mkdirSync(repo);
    seedRepo(repo);
    if (repository.ignore !== undefined) {
      writeFileSync(join(repo, ".gitignore"), `${readFileSync(join(repo, ".gitignore"), "utf8")}${repository.ignore}`);
      execFileSync("git", ["commit", "-q", "-am", "ignore"], { cwd: repo, stdio: "pipe" });
    }
    for (const [file, body] of Object.entries({
      "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n"),
      "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\nharness: cursor\n"),
    })) {
      mkdirSync(join(directory, file, ".."), { recursive: true });
      writeFileSync(join(directory, file), body);
    }
  }
  const primary = restart?.primary ?? inMemoryStores();
  const codex = harnessStub(stubs.codex);
  const cursor = harnessStub(stubs.cursor);
  // `leaks`: a harness whose vendor limit failed it, so a run fed `read-only` still does its work.
  const harness = (id: string, stub: typeof codex, { leaks, ...extra }: Partial<Harness> & { leaks?: true } = {}): Harness =>
    Object.assign(extra, {
      id,
      label: id,
      agent: leaks === true ? (feeds: Parameters<typeof stub.slot>[0]) => stub.slot({ ...feeds, access: undefined }) : stub.slot,
      readiness: async () => ({ ready: true as const }),
      pass: [],
    });
  const state = createFlowState({
    kits: [
      harnesses({
        workspace: failingOnce(
          localWorkspaceHost({
            root: join(root, "runs"),
            remotes: { allow: ["file"] },
            source: () => ({ kind: "repo", repo: `file://${repo}` }),
            ...(repository.setup === undefined ? {} : { setup: { command: repository.setup } }),
          }),
          repository.failFirstProvision === true,
        ),
        defaultHarness: "codex",
        judge: false,
        // `kitModeOnly`: the kit's own mode, `default`, whose runs were keyed `code` before it was renamed.
        ...(kitModeOnly
          ? {}
          : {
              modes: { implement: { instructions: brief("implement"), doneWhen: finished, requires: ["issue"] }, answer: { instructions: brief("answer"), doneWhen: finished } },
              defaultMode: "answer",
            }),
      }),
      workforce({ directory }),
    ],
    fill: { [harnesses.slots.harnesses]: [harness("codex", codex, models.codex), harness("cursor", cursor)] },
    stores: { default: { primary } },
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const stores = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: { path } },
    );
    return { status: res.status, body: (await res.json()) as any };
  };
  const conversation = await (async () => {
    if (restart !== undefined) return restart.conversation;
    const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    return created.body.session.id as string;
  })();
  const settle = async (requestId: string) => {
    for (let n = 0; n < 500 && (await stores.request.get(requestId))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return stores.request.get(requestId);
  };
  const userKey = `alice:~org:${DEFAULT_ORG_ID}`;
  const task = async (taskId: string) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    return Object.values(entries).map((entry) => entry.state as Stored).find((stored) => stored.id === taskId)!;
  };
  /** The task's run records, by key. */
  const records = async (taskId: string) =>
    Object.entries(await stores.resourceState.getByPrefix("user", userKey, "runs/")).filter(([key]) => key.includes(taskId.replace(/_/g, "-")) || key.includes(taskId));
  /** Rewrite the task's one run record. */
  const rewriteRecord = async (taskId: string, change: (record: Record<string, unknown>) => Record<string, unknown>) => {
    const [[key, record]] = await records(taskId);
    await stores.resourceState.set("user", userKey, key!, change(record!.state as Record<string, unknown>) as never, "any");
  };
  /** Move the task's one run record to the key and frozen mode a mode named `mode` wrote, before it was renamed. */
  const storeUnderFormerMode = async (taskId: string, mode: string) => {
    const [[key, record]] = await records(taskId);
    const state = record!.state as Record<string, unknown>;
    await stores.resourceState.delete("user", userKey, key!, "any");
    await stores.resourceState.set("user", userKey, key!.replace(/\/[^/]+$/, `/${mode}`), { ...state, frozenMode: mode } as never, "any");
  };
  /** File a no-pick task to core.coder from Lead's conversation, and wait for it to end. */
  const fileAndSettle = async (goal = "Why does the export skip archived rows?") => {
    const sent = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal, assignee: "core.coder" } });
    const filed = (await settle(sent.body.request.id))?.result?.output as { ok: boolean; taskId: string };
    expect(filed, JSON.stringify(filed)).toMatchObject({ ok: true });
    let stored = await task(filed.taskId);
    for (let n = 0; n < 500 && !FINISHED.includes(stored.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      stored = await task(filed.taskId);
    }
    return stored;
  };
  /** File a held no-pick task to core.coder, so nothing runs until the check releases it; answers its id. */
  const fileHeld = async (goal: string) => {
    const sent = await post(["agent", conversation, "actions", "createTask_tasks"], { userId: "alice", input: { goal, assignee: "core.coder", held: true } });
    const filed = (await settle(sent.body.request.id))?.result?.output as { ok: boolean; taskId: string };
    expect(filed, JSON.stringify(filed)).toMatchObject({ ok: true });
    return filed.taskId;
  };
  /** Release a held task with its stored input changed, as a row its filler wrote other values on; the next filing's pass claims it. */
  const releaseWith = async (taskId: string, input: (stored: Record<string, unknown>) => Record<string, unknown>) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === taskId)!;
    const state = entry.state as Stored;
    await stores.resourceState.set("session", conversation, key, { ...state, status: "pending", input: input(state.input ?? {}) } as never, "any");
  };
  /** Wait for a task to end. */
  const ended = async (taskId: string) => {
    let stored = await task(taskId);
    for (let n = 0; n < 500 && !FINISHED.includes(stored.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      stored = await task(taskId);
    }
    return stored;
  };
  /** The conversation's coding board, as a screen reads it. */
  const codingBoard = async () => (await post(["harnesses", "views", "codingBoard"], { userId: "alice", input: { sessionId: conversation } })).body.output as any[];
  /** A line typed in the run's own session, through its door. */
  const say = async (sessionId: string, message: string) => {
    const sent = await post(["coder", sessionId, "actions", "respond"], { userId: "alice", input: { message } });
    if (sent.status !== 202) return { error: JSON.stringify(sent.body) };
    const done = await settle(sent.body.request.id);
    return { error: done?.result?.error === undefined ? undefined : JSON.stringify(done.result.error), status: done?.status };
  };
  return { codex, cursor, repo, fileAndSettle, fileHeld, releaseWith, ended, codingBoard, task, records, rewriteRecord, storeUnderFormerMode, say, userKey, conversation, stores, again: { root, primary, conversation }, state };
}

describe("a coding task's run settings", () => {
  it("run a no-pick filing on the filled default harness, not its worker's own, and freeze them on the run record", async () => {
    const app = await boot();
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(app.codex.runs).toHaveLength(1);
    expect(app.cursor.runs).toHaveLength(0);
    const [[, record]] = await app.records(done.id);
    expect(record!.state).toMatchObject({ frozenHarness: "codex", frozenModel: null, frozenPlan: false, frozenReview: false, frozenMode: "answer", source: null });
  });

  // FIX-2878. Without a frozen model a task runs whatever its harness was built with, so a model
  // named once (by a user, or by the run that filed it) never reaches the run.
  it("freeze the default harness's default model on a no-pick filing, and feed it to the run", async () => {
    const app = await boot({}, false, { codex: { defaultModel: "gpt-6-luna" } });
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(done.input).toMatchObject({ harness: "codex", model: "gpt-6-luna" });
    expect(app.codex.runs.map((run) => run.model)).toEqual(["gpt-6-luna"]);
    const [[, record]] = await app.records(done.id);
    expect(record!.state).toMatchObject({ frozenHarness: "codex", frozenModel: "gpt-6-luna" });
  });

  it("talk to a finished run on the model its first claim froze", async () => {
    const app = await boot({}, false, { codex: { defaultModel: "gpt-6-luna" } });
    const done = await app.fileAndSettle();
    expect((await app.say(done.run!.sessionId!, "And the deleted rows?")).error).toBeUndefined();
    expect(app.codex.runs.map((run) => run.model)).toEqual(["gpt-6-luna", "gpt-6-luna"]);
  });

  // A harness that can't name its default up front (Claude Code, a Codex built with no model) still
  // freezes a concrete model: the one its list marks as the default at the first claim. Freezing
  // null would run whatever the vendor's default is at each attempt.
  it("freeze the default the harness's list marks when it declares none, and keep it after that default moves", async () => {
    const listing = (id: string): Partial<Harness> => ({
      models: async () => ({ status: "models", models: [{ id, label: id, isDefault: true }, { id: "gpt-old", label: "old", isDefault: false }] }),
    });
    const before = await boot({}, false, { codex: listing("gpt-6-luna") });
    const done = await before.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(before.codex.runs.map((run) => run.model)).toEqual(["gpt-6-luna"]);
    const [[, record]] = await before.records(done.id);
    expect(record!.state).toMatchObject({ frozenModel: "gpt-6-luna", frozenModelRefusal: null });
    const entries = await before.stores.resourceState.getByPrefix("session", before.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === done.id)!;
    const { output: _output, completedAt: _completedAt, leaseUntil: _leaseUntil, ...rest } = entry.state as Record<string, unknown>;
    await before.stores.resourceState.set("session", before.conversation, key, { ...rest, status: "pending" } as never, "any");
    // The vendor's default moves on.
    await before.state.dispose();
    const app = await boot({}, false, { codex: listing("gpt-7") }, before.again);
    await app.fileAndSettle("Which rows does the nightly export read?");
    expect((await app.ended(done.id)).status).toBe("completed");
    expect(app.codex.runs.map((run) => run.model).sort()).toEqual(["gpt-6-luna", "gpt-7"]);
  });

  it("keep a task claimed again on the model its first claim froze, though the harness's default changed and the task's model went", async () => {
    const before = await boot({}, false, { codex: { defaultModel: "gpt-6-luna" } });
    const done = await before.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    // The task is to run again, and its stored model is gone: only the freeze holds it.
    const entries = await before.stores.resourceState.getByPrefix("session", before.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === done.id)!;
    const { output: _output, completedAt: _completedAt, leaseUntil: _leaseUntil, ...rest } = entry.state as Record<string, unknown>;
    const { model: _model, ...input } = (rest.input ?? {}) as Record<string, unknown>;
    await before.stores.resourceState.set("session", before.conversation, key, { ...rest, input, status: "pending" } as never, "any");
    // The app is redeployed with another default model.
    await before.state.dispose();
    const app = await boot({}, false, { codex: { defaultModel: "gpt-7" } }, before.again);
    // Another filing runs the board's pass, which claims the task again.
    await app.fileAndSettle("Which rows does the nightly export read?");
    let again = await app.task(done.id);
    for (let n = 0; n < 500 && !FINISHED.includes(again.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      again = await app.task(done.id);
    }
    expect(again.status, JSON.stringify(again)).toBe("completed");
    // The task runs again on its frozen model; the one filed after the change runs the new default.
    expect(app.codex.runs.map((run) => run.model).sort()).toEqual(["gpt-6-luna", "gpt-7"]);
  });

  // FIX-2878. A model the harness can't run would fail the run at its vendor, or run something
  // else untold: the claim runs the harness's default instead, and says which model it refused and why.
  describe("a model its harness doesn't list", () => {
    const listing = (ids: string[]): Partial<Harness> => ({
      defaultModel: "gpt-6-luna",
      models: async () => ({ status: "models", models: ids.map((id) => ({ id, label: id, isDefault: id === "gpt-6-luna" })) }),
    });

    it("runs the harness's default, and the run record and the coding board say which model was refused", async () => {
      const app = await boot({}, false, { codex: listing(["gpt-6-luna", "gpt-7"]) });
      const held = await app.fileHeld("Skip archived rows");
      await app.releaseWith(held, (input) => ({ ...input, model: "gpt-gone" }));
      await app.fileAndSettle("Which rows does the nightly export read?");
      const done = await app.ended(held);
      expect(done.status, JSON.stringify(done)).toBe("completed");
      expect(app.codex.runs.map((run) => run.model)).toEqual(["gpt-6-luna", "gpt-6-luna"]);
      const [[, record]] = await app.records(held);
      expect(record!.state).toMatchObject({ frozenModel: "gpt-6-luna" });
      expect((record!.state as { frozenModelRefusal?: string }).frozenModelRefusal).toMatch(/gpt-gone/);
      const shown = (await app.codingBoard()).find((entry: { id: string }) => entry.id === held);
      expect(shown.modelRefused).toMatch(/gpt-gone/);
    });

    it("runs a model it lists as named, refusing nothing", async () => {
      const app = await boot({}, false, { codex: listing(["gpt-6-luna", "gpt-7"]) });
      const held = await app.fileHeld("Skip archived rows");
      await app.releaseWith(held, (input) => ({ ...input, model: "gpt-7" }));
      await app.fileAndSettle("Which rows does the nightly export read?");
      expect((await app.ended(held)).status).toBe("completed");
      expect(app.codex.runs.map((run) => run.model).sort()).toEqual(["gpt-6-luna", "gpt-7"]);
      const [[, record]] = await app.records(held);
      expect(record!.state).toMatchObject({ frozenModel: "gpt-7", frozenModelRefusal: null });
    });

    it("runs the default when the harness can't list its models, naming the reason", async () => {
      const app = await boot({}, false, { codex: { defaultModel: "gpt-6-luna", models: async () => ({ status: "failed", reason: "no answer in time" }) } });
      const held = await app.fileHeld("Skip archived rows");
      await app.releaseWith(held, (input) => ({ ...input, model: "gpt-7" }));
      await app.fileAndSettle("Which rows does the nightly export read?");
      expect((await app.ended(held)).status).toBe("completed");
      expect(app.codex.runs.map((run) => run.model)).toEqual(["gpt-6-luna", "gpt-6-luna"]);
      const [[, record]] = await app.records(held);
      expect((record!.state as { frozenModelRefusal?: string }).frozenModelRefusal).toMatch(/gpt-7.*no answer in time/);
    });

    it("tells two variants of one model apart by their params", async () => {
      const app = await boot({}, false, {
        codex: {
          defaultModel: "grok-5",
          models: async () => ({
            status: "models",
            models: [{ id: "grok-5", label: "Grok 5", isDefault: false, variants: [{ params: [{ id: "effort", value: "high" }], label: "high", isDefault: true }] } as never],
          }),
        },
      });
      const listed = await app.fileHeld("Skip archived rows");
      const unlisted = await app.fileHeld("Skip deleted rows");
      await app.releaseWith(listed, (input) => ({ ...input, model: { id: "grok-5", params: { effort: "high" } } }));
      await app.releaseWith(unlisted, (input) => ({ ...input, model: { id: "grok-5", params: { effort: "low" } } }));
      await app.fileAndSettle("Which rows does the nightly export read?");
      await app.ended(listed);
      await app.ended(unlisted);
      const [[, ran]] = await app.records(listed);
      expect(ran!.state).toMatchObject({ frozenModel: { id: "grok-5", params: { effort: "high" } }, frozenModelRefusal: null });
      const [[, refused]] = await app.records(unlisted);
      expect(refused!.state).toMatchObject({ frozenModel: "grok-5" });
      expect((refused!.state as { frozenModelRefusal?: string }).frozenModelRefusal).toMatch(/grok-5.*low/);
    });
  });

  it("keep a retry on what the first claim froze, whatever the task's input says by then", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    const first = () => app.codex.runs.length === 1;
    app = await boot({
      codex: {
        // The first attempt fails; meanwhile the task's input is made to name another harness.
        statusOf: () => (first() ? "errored" : "completed"),
        duringRun: async () => {
          if (!first()) return;
          const entries = await app.stores.resourceState.getByPrefix("session", app.conversation, "tasks/");
          const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).status === "in_progress")!;
          const state = entry.state as Stored;
          await app.stores.resourceState.set("session", app.conversation, key, { ...state, input: { ...state.input, harness: "cursor" } } as never, "any");
        },
      },
    });
    const done = await app.fileAndSettle();
    expect(app.codex.runs.length, JSON.stringify(done)).toBe(2);
    expect(app.cursor.runs).toHaveLength(0);
    // The retry continued the session the first attempt's harness confirmed.
    expect(app.codex.runs[1]!.resume).toBe(app.codex.runs[0]!.session);
  });

  it("start a run whose record froze nothing fresh at its next claim, once, and freeze it then", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    const first = () => app.codex.runs.length === 1;
    app = await boot({
      codex: {
        statusOf: () => (first() ? "errored" : "completed"),
        duringRun: async (run) => {
          if (!first()) return;
          // The record as a build before the freeze left it: a session, and no run settings.
          const entries = await app.stores.resourceState.getByPrefix("user", app.userKey, "runs/");
          for (const [key, entry] of Object.entries(entries)) {
            const state = entry.state as Record<string, unknown>;
            await app.stores.resourceState.set("user", app.userKey, key, { ...state, sessionId: run.session, frozenHarness: null, frozenModel: null, frozenPlan: null, frozenReview: null, frozenMode: null } as never, "any");
          }
        },
      },
    });
    const done = await app.fileAndSettle();
    expect(app.codex.runs).toHaveLength(2);
    // Its session may be another harness's: the next claim doesn't resume it.
    expect(app.codex.runs[1]!.resume).toBeNull();
    const [[, record]] = await app.records(done.id);
    expect(record!.state).toMatchObject({ frozenHarness: "codex", frozenMode: "answer" });
  });

  it("refuse a line into a finished run whose record froze nothing, by name, and talk to one that froze them", async () => {
    const app = await boot();
    const done = await app.fileAndSettle();
    const session = done.run?.sessionId;
    expect(session, JSON.stringify(done)).toBeDefined();
    expect((await app.say(session!, "And the deleted rows?")).error).toBeUndefined();
    expect(app.codex.runs).toHaveLength(2);
    await app.rewriteRecord(done.id, (record) => ({ ...record, frozenHarness: null, frozenModel: null, frozenPlan: null, frozenReview: null, frozenMode: null }));
    const refused = await app.say(session!, "And the archived ones?");
    expect(refused.error).toContain("ran before its coder was recorded with it");
    expect(app.codex.runs).toHaveLength(2);
  });

  it("never take a run record another incarnation of the task's id froze: a task filed again under it freezes its own and starts fresh", async () => {
    const app = await boot();
    const gone = await app.fileAndSettle();
    expect(gone.status, JSON.stringify(gone)).toBe("completed");
    // Its record names its own incarnation and session; make its settings tell, should they be taken.
    await app.rewriteRecord(gone.id, (record) => ({ ...record, frozenHarness: "cursor" }));
    // The task is deleted, and another filed under the same id: a new incarnation, never claimed.
    const entries = await app.stores.resourceState.getByPrefix("session", app.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === gone.id)!;
    const { run: _run, output: _output, completedAt: _completedAt, startedAt: _startedAt, leaseUntil: _leaseUntil, ...rest } = entry.state as Record<string, unknown>;
    await app.stores.resourceState.set("session", app.conversation, key, { ...rest, status: "pending", attempts: 0, incarnationId: "a-later-incarnation" } as never, "any");
    // Another filing runs the board's pass, which starts the task filed again too.
    await app.fileAndSettle("Which rows does the nightly export read?");
    let again = await app.task(gone.id);
    for (let n = 0; n < 500 && !FINISHED.includes(again.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      again = await app.task(gone.id);
    }
    expect(again.status, JSON.stringify(again)).toBe("completed");
    expect(app.cursor.runs).toHaveLength(0);
    const ranAgain = app.codex.runs.slice(1);
    expect(ranAgain.length).toBeGreaterThan(0);
    // No run after the first resumed the deleted task's session.
    for (const run of ranAgain) expect(run.resume).not.toBe(app.codex.runs[0]!.session);
  });

  it("never take a run record frozen before incarnations were recorded for a task filed again under its id with one", async () => {
    const app = await boot();
    const gone = await app.fileAndSettle();
    expect(gone.status, JSON.stringify(gone)).toBe("completed");
    // A task stored before incarnation ids: its first claim froze settings on a record naming no incarnation.
    await app.rewriteRecord(gone.id, (record) => ({ ...record, incarnationId: null, frozenHarness: "cursor" }));
    // The task is deleted, and another filed under the same id, which does carry an incarnation.
    const entries = await app.stores.resourceState.getByPrefix("session", app.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === gone.id)!;
    const { run: _run, output: _output, completedAt: _completedAt, startedAt: _startedAt, leaseUntil: _leaseUntil, ...rest } = entry.state as Record<string, unknown>;
    await app.stores.resourceState.set("session", app.conversation, key, { ...rest, status: "pending", attempts: 0, incarnationId: "a-later-incarnation" } as never, "any");
    await app.fileAndSettle("Which rows does the nightly export read?");
    let again = await app.task(gone.id);
    for (let n = 0; n < 500 && !FINISHED.includes(again.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      again = await app.task(gone.id);
    }
    expect(again.status, JSON.stringify(again)).toBe("completed");
    expect(app.cursor.runs).toHaveLength(0);
    const ranAgain = app.codex.runs.slice(1);
    expect(ranAgain.length).toBeGreaterThan(0);
    for (const run of ranAgain) expect(run.resume).not.toBe(app.codex.runs[0]!.session);
  });

  it("run a task frozen under a mode's former name in the mode it became, on its session: a line and a retry both", async () => {
    const app = await boot({}, true);
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    const session = app.codex.runs[0]!.session;
    // Its first claim froze mode `code`, under `code`'s key; the app's mode is now `default`, formerly `code`.
    await app.storeUnderFormerMode(done.id, "code");
    // A line typed in its session reaches the run, on its session.
    expect((await app.say(done.run!.sessionId!, "And the deleted rows?")).error).toBeUndefined();
    expect(app.codex.runs).toHaveLength(2);
    expect(app.codex.runs[1]!.resume).toBe(session);
    // A retry of the task runs in the mode `code` became, on its session.
    const entries = await app.stores.resourceState.getByPrefix("session", app.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === done.id)!;
    const { output: _output, completedAt: _completedAt, leaseUntil: _leaseUntil, ...rest } = entry.state as Record<string, unknown>;
    await app.stores.resourceState.set("session", app.conversation, key, { ...rest, status: "pending" } as never, "any");
    await app.fileAndSettle("Which rows does the nightly export read?");
    let again = await app.task(done.id);
    for (let n = 0; n < 500 && !FINISHED.includes(again.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      again = await app.task(done.id);
    }
    expect(again.status, JSON.stringify(again)).toBe("completed");
    expect(app.codex.runs.filter((run) => run.resume === session).length, JSON.stringify(app.codex.runs.map((run) => run.resume))).toBeGreaterThanOrEqual(2);
  });

  it("find a finished run's session by the mode its claim froze, though the task now reads as another mode", async () => {
    const app = await boot();
    const done = await app.fileAndSettle();
    // The mode the task would read as now differs from the one its first claim froze (`answer`),
    // as when an app's default mode changes after the freeze.
    const entries = await app.stores.resourceState.getByPrefix("session", app.conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as Stored).id === done.id)!;
    const state = entry.state as Stored;
    await app.stores.resourceState.set("session", app.conversation, key, { ...state, input: { ...state.input, mode: "implement", issue: "FIX-9" } } as never, "any");
    expect((await app.say(done.run!.sessionId!, "And the deleted rows?")).error).toBeUndefined();
    expect(app.codex.runs).toHaveLength(2);
    expect(app.codex.runs[1]!.resume).toBe(app.codex.runs[0]!.session);
  });
});

// FIX-2878. A plan worker exists so a coder can look before anyone lets it change things. That holds
// only if a plan harness's tasks always run as plan runs, whatever a filer or a stored row says; a
// task asking for plan never runs on a harness that would write; and a plan run that wrote anyway is
// caught, by name, while another task's branch or git's own housekeeping never fails it.
describe("a plan run", () => {
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" }).trim();
  /** The read-only default harness, whose vendor limit failed, so its run does what `duringRun` says. */
  const leaky = (duringRun: HarnessStubOptions["duringRun"]) => [{ codex: { duringRun } }, false, { codex: { access: "read-only" as const, leaks: true as const } }] as const;

  it("is what a read-only harness runs: its plan setting frozen true, and every run fed read-only", async () => {
    const app = await boot({}, false, { codex: { access: "read-only" } });
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(done.input).toMatchObject({ harness: "codex", plan: true });
    expect(app.codex.runs.map((run) => run.access)).toEqual(["read-only"]);
    const [[, record]] = await app.records(done.id);
    expect(record!.state).toMatchObject({ frozenHarness: "codex", frozenPlan: true });
  });

  it("is what a read-only harness runs though the task's plan says false", async () => {
    const app = await boot({}, false, { codex: { access: "read-only" } });
    const held = await app.fileHeld("Skip archived rows");
    await app.releaseWith(held, (input) => ({ ...input, plan: false }));
    await app.fileAndSettle("Which rows does the nightly export read?");
    expect((await app.ended(held)).status).toBe("completed");
    const [[, record]] = await app.records(held);
    expect(record!.state).toMatchObject({ frozenPlan: true });
  });

  it("is refused at the claim, by name, on a harness that isn't a plan harness, and nothing runs", async () => {
    const app = await boot();
    const held = await app.fileHeld("Skip archived rows");
    await app.releaseWith(held, (input) => ({ ...input, plan: true }));
    await app.fileAndSettle("Which rows does the nightly export read?");
    const refused = await app.ended(held);
    expect(refused.status).not.toBe("completed");
    expect(refused.error).toMatch(/plan_unsupported: this task runs as a plan run, and harness "codex" isn't a plan harness/);
    // Only the other task ran.
    expect(app.codex.runs).toHaveLength(1);
  });

  it("fails when it wrote a file in its worktree, naming the file", async () => {
    const app = await boot(...leaky((run) => writeFileSync(join(run.cwd, "notes.md"), "a plan\n")));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run wrote .*notes\.md/);
  });

  // A program named in the repository's config runs as the host on the next git call that reads the
  // index: a plan run that set one wrote, though no file or ref of its own moved.
  // A checkout handed back with no baseline on its record may already hold an earlier attempt's
  // write; a baseline taken now would absorb it, so the check refuses to call that checkout clean.
  it("fails a turn on a reused checkout whose record has no baseline, naming it, though an earlier attempt's write is on disk", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    const first = (): boolean => app.codex.runs.length === 1;
    app = await boot(
      {
        codex: {
          statusOf: (): "errored" | "completed" => (first() ? "errored" : "completed"),
          duringRun: async (run) => {
            if (!first()) return;
            writeFileSync(join(run.cwd, ".env"), "TOKEN=1\n");
            // The record as a build before baselines were kept left it.
            for (const [key, entry] of Object.entries(await app.stores.resourceState.getByPrefix("user", app.userKey, "runs/"))) {
              await app.stores.resourceState.set("user", app.userKey, key, { ...(entry.state as Record<string, unknown>), planBaseline: null } as never, "any");
            }
          },
        },
      },
      false,
      { codex: { access: "read-only", leaks: true } },
      undefined,
      { ignore: ".env\n" },
    );
    const done = await app.fileAndSettle();
    expect(app.codex.runs).toHaveLength(2);
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run has no baseline for a reused checkout/);
  });

  // No agent turn ran in a checkout whose setup failed, so nothing there is a plan run's write: a
  // retry must take the baseline, or a plan task whose first setup failed could never pass.
  it("takes the baseline on a retry after the first attempt failed in setup, before any turn ran, and completes", async () => {
    const app = await boot({}, false, { codex: { access: "read-only", leaks: true } }, undefined, { failFirstProvision: true });
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(app.codex.runs).toHaveLength(1);
  });

  // The repository's config, info files and hooks outlive a worktree: a tree made again must not make
  // a fresh settings baseline that takes in what an earlier attempt wrote to them.
  it("fails a no-op retry in a recreated worktree when an earlier attempt wrote a filter to the shared config", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    const first = (): boolean => app.codex.runs.length === 1;
    app = await boot(
      {
        codex: {
          statusOf: (): "errored" | "completed" => (first() ? "errored" : "completed"),
          duringRun: (run) => {
            if (!first()) return;
            git(run.cwd, "config", "filter.x.clean", "/bin/cat");
            // The worktree goes, so the next attempt makes it again.
            const common = git(run.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
            rmSync(run.cwd, { recursive: true, force: true });
            git(common, "--git-dir", common, "worktree", "prune");
          },
        },
      },
      false,
      { codex: { access: "read-only", leaks: true } },
    );
    const done = await app.fileAndSettle();
    expect(app.codex.runs).toHaveLength(2);
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run changed its repository's git settings \(config\)/);
  });

  // A settings file read by its link text alone hides an edit to what it points at.
  it("fails when it edited the target of a symlinked git config, naming the file", async () => {
    let common = "";
    const app = await boot(
      ...leaky((run) => {
        common = git(run.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
        writeFileSync(join(common, "config.actual"), `${readFileSync(join(common, "config.actual"), "utf8")}[filter "x"]\n\tclean = /bin/cat\n`);
      }),
      undefined,
      // Setup, run in the checkout before the baseline, moves the shared config behind a link.
      {
        setup: [
          process.execPath,
          "-e",
          `const fs=require("fs"),p=require("path"),c=require("child_process");const g=c.execFileSync("git",["rev-parse","--path-format=absolute","--git-common-dir"],{encoding:"utf8"}).trim();if(!fs.lstatSync(p.join(g,"config")).isSymbolicLink()){fs.renameSync(p.join(g,"config"),p.join(g,"config.actual"));fs.symlinkSync("config.actual",p.join(g,"config"))}`,
        ],
      },
    );
    const done = await app.fileAndSettle();
    expect(fs.lstatSync(join(common, "config")).isSymbolicLink()).toBe(true);
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run changed its repository's git settings \(config\)/);
  });

  // `branch.<name>.mergeOptions` reaches the host's own merge when it lands work: only the upstream keys the host writes are its.
  it("fails when it set merge options on a branch, though the host's upstream keys under branch are passed over", async () => {
    const app = await boot(...leaky((run) => void git(run.cwd, "config", "branch.main.mergeOptions", "-s ours")));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run changed its repository's git settings \(config\)/);
  });

  // A line into a finished plan task resumes its harness on the kept checkout: that turn is a plan turn too.
  it("names what a talk turn on a finished plan task wrote, as the talk's error", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    app = await boot(...leaky((run) => (app.codex.runs.length > 1 ? writeFileSync(join(run.cwd, "notes.md"), "a plan\n") : undefined)));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    const talked = await app.say(done.run!.sessionId!, "And the deleted rows?");
    expect(app.codex.runs).toHaveLength(2);
    expect(talked.error).toMatch(/plan run wrote .*notes\.md/);
  });

  // Every turn asks whether its run is a plan run; on a full-access run the answer is on the run's state, not in the store.
  it("reads no run record to tell whether a full-access run is a plan run, on any of its turns", async () => {
    const app = await boot();
    recordReads.forPlanCheck = 0;
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    expect(app.codex.runs).toHaveLength(1);
    expect(recordReads.forPlanCheck).toBe(0);
  });

  // A run frozen as a plan run stays one: a redeploy that turns its harness to full access gets no talk turn there.
  it("refuses a talk turn on a finished plan task whose harness is no longer read-only, by name", async () => {
    const before = await boot({}, false, { codex: { access: "read-only" } });
    const done = await before.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
    await before.state.dispose();
    // The app is redeployed with the same harness id at full access.
    const app = await boot({}, false, {}, before.again);
    const talked = await app.say(done.run!.sessionId!, "And the deleted rows?");
    expect(talked.error).toMatch(/plan_unsupported: /);
    expect(app.codex.runs).toHaveLength(0);
  });

  // A harness that throws ends its step with an error, not a handle: the write must be named on that path too.
  it("names what a turn wrote before its harness threw, beside the harness's own error", async () => {
    const app = await boot(
      ...leaky((run) => {
        writeFileSync(join(run.cwd, "notes.md"), "a plan\n");
        throw new Error("the vendor's process crashed");
      }),
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run wrote .*notes\.md/);
    expect(done.error).toMatch(/the vendor's process crashed/);
  });

  // A turn that writes and then errors would otherwise be retried as an ordinary failure, the write unnamed.
  it("names what an errored turn wrote, beside the harness's own error", async () => {
    const app = await boot({ codex: { status: "errored", outcome: "failed", finalMessage: "the vendor gave up", duringRun: (run) => writeFileSync(join(run.cwd, "notes.md"), "a plan\n") } }, false, {
      codex: { access: "read-only", leaks: true },
    });
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run wrote .*notes\.md/);
    expect(done.error).toMatch(/the vendor gave up/);
  });

  // The host writes its own keys to the shared config while a plan run works (a preview build, another
  // task's upstream); those are not the run's writes. Any other key is.
  it("passes while the host writes its preview and upstream keys to the shared config, and fails on a filter or core key", async () => {
    const hostWrites = (cwd: string) => {
      const common = git(cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
      git(common, "--git-dir", common, "config", "--local", "--add", "preview.branch", "fsd/another-task");
      git(common, "--git-dir", common, "config", "--local", "rerere.enabled", "true");
      git(common, "--git-dir", common, "config", "--local", "rerere.autoupdate", "true");
      git(common, "--git-dir", common, "config", "--local", "branch.fsd/another-task.remote", "origin");
    };
    const quiet = await boot(...leaky((run) => hostWrites(run.cwd)));
    expect((await quiet.fileAndSettle()).status).toBe("completed");
    for (const key of ["filter.lfs.clean", "core.editor"]) {
      const app = await boot(...leaky((run) => (hostWrites(run.cwd), void git(run.cwd, "config", key, "/bin/false"))));
      const done = await app.fileAndSettle();
      expect(done.status, key).not.toBe("completed");
      expect(done.error).toMatch(/plan run changed its repository's git settings \(.*config\)/);
    }
  });

  it("fails when it set an fsmonitor program in its repository's git config, naming the file", async () => {
    const app = await boot(...leaky((run) => void git(run.cwd, "config", "core.fsmonitor", "/bin/false")));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run changed its repository's git settings \(.*config\)/);
  });

  // The checkout outlasts an attempt: a baseline taken again at the retry would hold the first
  // attempt's write, and the retry would pass with it still on disk.
  it.each([
    ["an ignored file", (cwd: string): void => writeFileSync(join(cwd, ".env"), "TOKEN=1\n"), /plan run wrote \.env, which git ignores/],
    ["its git config", (cwd: string): void => void git(cwd, "config", "core.fsmonitor", "/bin/false"), /plan run changed its repository's git settings \(.*config\)/],
  ] as const)("fails on a retry that wrote nothing when the attempt before it wrote %s and failed", async (_what, write, named) => {
    let app!: Awaited<ReturnType<typeof boot>>;
    const first = () => app.codex.runs.length === 1;
    app = await boot(
      { codex: { statusOf: () => (first() ? "errored" : "completed"), duringRun: (run) => (first() ? write(run.cwd) : undefined) } },
      false,
      { codex: { access: "read-only", leaks: true } },
      undefined,
      { ignore: ".env\n" },
    );
    const done = await app.fileAndSettle();
    expect(app.codex.runs).toHaveLength(2);
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(named);
  });

  it("fails when it staged a change and put the file's bytes back, naming the index", async () => {
    const app = await boot(
      ...leaky((run) => {
        writeFileSync(join(run.cwd, "tracked.txt"), "staged, then put back\n");
        git(run.cwd, "add", "tracked.txt");
        writeFileSync(join(run.cwd, "tracked.txt"), "content the checkout should carry\n");
      }),
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run staged changes in its index/);
  });

  it("fails when it moved its branch, naming the ref", async () => {
    const app = await boot(...leaky((run) => void git(run.cwd, "-c", "user.email=a@b.c", "-c", "user.name=a", "commit", "--allow-empty", "-m", "a plan")));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run moved refs\/heads\//);
  });

  it("fails when it made a branch of its own and switched to it, naming the branch", async () => {
    const app = await boot(...leaky((run) => void git(run.cwd, "checkout", "-q", "-B", "my-plan")));
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run switched its checkout to refs\/heads\/my-plan/);
  });

  // A question holds the task with the run's work in place: a write held behind a question would
  // reach the user as a plan's answer, so the write is caught before any question is read.
  it("fails when it wrote a file and then asked a question, naming the file, and is never held", async () => {
    const app = await boot(
      ...leaky((run) => {
        writeFileSync(join(run.cwd, "notes.md"), "a plan\n");
        for (const attempt of [1, 2]) for (const n of [1, 2, 3]) {
          mkdirSync(join(askMarkerPath(run.cwd, attempt, n), ".."), { recursive: true });
          writeFileSync(askMarkerPath(run.cwd, attempt, n), "Which export do you mean?\n");
        }
      }),
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("errored");
    expect(done.error).toMatch(/plan run wrote .*notes\.md/);
  });

  // A write git ignores (`.env`, a build folder) is still a write; what setup left before the run is not the run's.
  it("fails when it wrote a file git ignores, naming it", async () => {
    const app = await boot(...leaky((run) => writeFileSync(join(run.cwd, ".env"), "TOKEN=1\n")), undefined, { ignore: ".env\n" });
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    // The retry finds the first attempt's `.env` in its checkout and writes it again: changed, by then.
    expect(done.error).toMatch(/plan run (wrote|changed) \.env, which git ignores/);
  });

  it("fails when it changed an ignored file that was there before it, naming it", async () => {
    const app = await boot(
      ...leaky(async (run) => {
        await new Promise((r) => setTimeout(r, 20));
        writeFileSync(join(run.cwd, ".env"), "TOKEN=2, longer\n");
      }),
      undefined,
      { ignore: ".env\n", setup: writes({ ".env": "TOKEN=1\n" }) },
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).not.toBe("completed");
    expect(done.error).toMatch(/plan run changed .*\.env/);
  });

  it("passes over ignored files and folders setup made before it, and, unseen, a write deep inside such a folder", async () => {
    const app = await boot(
      ...leaky((run) => writeFileSync(join(run.cwd, "node_modules", "pkg", "added.js"), "// the documented blind spot\n")),
      undefined,
      {
        ignore: "node_modules/\n.env\n",
        setup: writes({ "node_modules/pkg/index.js": "module.exports = 1;\n", ".env": "TOKEN=1\n" }),
      },
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
  });

  it("passes while another task makes a branch, and a fetch and a gc run, in the repository it shares", async () => {
    let app!: Awaited<ReturnType<typeof boot>>;
    app = await boot(
      ...leaky((run) => {
        const common = git(run.cwd, "rev-parse", "--path-format=absolute", "--git-common-dir");
        // Another task's branch, made in the shared repository, not this run's checkout.
        git(common, "--git-dir", common, "branch", "-f", "fsd/another-task", git(run.cwd, "rev-parse", "HEAD"));
        // Origin moves on, and the shared repository fetches it and packs its refs.
        writeFileSync(join(app.repo, "later.txt"), "later\n");
        git(app.repo, "add", "later.txt");
        git(app.repo, "commit", "-q", "-m", "later");
        git(run.cwd, "fetch", "-q", app.repo, "+refs/heads/main:refs/remotes/upstream/main");
        git(run.cwd, "gc", "-q");
      }),
    );
    const done = await app.fileAndSettle();
    expect(done.status, JSON.stringify(done)).toBe("completed");
  });
});

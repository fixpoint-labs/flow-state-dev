/**
 * A follow-up of a finished coding task, through the harness kit's coder as a
 * conversation files it and you talk to it.
 *
 * Why it matters: a follow-up is "now also handle X" on work its root already
 * did. It must continue the root's run: the root's checkout and branch, with
 * the root's commits in place, and the root's coding session. And the coder's
 * session door must find that same run afterwards, so a line typed in the
 * session resumes the session the follow-up left, not "no session to continue".
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import { harnessStub } from "../src/harness-stub";
import type { CompletionRunContext, PromptRunContext } from "../src/manager";
import { harnesses } from "../src/kit";
import { seedRepo } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

function team(root: string): string {
  const dir = join(root, "team");
  const files = {
    "teams/core/workers/lead/WORKER.md": worker("Lead", "delegates:\n  - core.coder\n"),
    "teams/core/workers/coder/WORKER.md": worker("Coder", "flow: coder\nharness: stub\n"),
  };
  for (const [file, body] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), body);
  }
  return dir;
}

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Two modes, `first` the default, each run's prompt naming its mode. */
const twoModes = {
  modes: {
    first: { instructions: (_run: PromptRunContext) => "first", doneWhen: (run: CompletionRunContext) => run.stopReport === "finished" },
    second: { instructions: (_run: PromptRunContext) => "second", doneWhen: (run: CompletionRunContext) => run.stopReport === "finished" },
  },
  defaultMode: "first",
};

async function boot(modes: Partial<typeof twoModes> = {}) {
  const root = mkdtempSync(join(tmpdir(), "fsd-follow-up-run-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  // Each run commits a file of its own, and notes the log it worked on.
  const logs: string[] = [];
  const stub = harnessStub({
    finalMessage: "done",
    duringRun: (run) => {
      logs.push(git(run.cwd, "log", "--format=%s"));
      writeFileSync(join(run.cwd, `${run.session}.txt`), `${run.session}\n`);
      git(run.cwd, "add", `${run.session}.txt`);
      git(run.cwd, "-c", "user.email=stub@example.test", "-c", "user.name=Stub", "commit", "-q", "-m", `work of ${run.session}`);
    },
  });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  // A second harness, for a follow-up filed while another is in force.
  const other = harnessStub({ finalMessage: "done" });
  const otherHarness: Harness = { id: "other", label: "Other", agent: other.slot, readiness: async () => ({ ready: true }), pass: [] };
  const directory = team(root);
  const workspace = localWorkspaceHost({ root: join(root, "runs"), remotes: { allow: ["file"] }, source: () => ({ kind: "repo", repo: `file://${repo}` }) });
  const state = createFlowState({
    kits: [harnesses({ workspace, judge: false, ...modes }), workforce({ directory })],
    fill: { [harnesses.slots.harnesses]: [harness, otherHarness] },
    stores: { default: { primary: inMemoryStores() } },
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
  /** Send an action and answer its request once it has ended. */
  const send = async (path: string[], input: Record<string, unknown>) => {
    const sent = await post(path, { userId: "alice", input });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    for (let n = 0; n < 300 && (await stores.request.get(sent.body.request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return (await stores.request.get(sent.body.request.id))!;
  };
  const created = await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const conversation = created.body.session.id as string;
  // Run records are the user's, across sessions; the tasks are the conversation's board.
  const userKey = `alice:~org:${DEFAULT_ORG_ID}`;
  const stored = async (taskId: string) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    return Object.values(entries).map((entry) => entry.state as Record<string, any>).find((task) => task.id === taskId)!;
  };
  /** File a task in the conversation, and answer its stored task once it has ended. */
  const fileAndSettle = async (input: Record<string, unknown>) => {
    const filed = (await send(["agent", conversation, "actions", "createTask_tasks"], input)).result?.output as { ok: boolean; taskId?: string; task?: { id: string } };
    expect(filed.ok, JSON.stringify(filed)).toBe(true);
    const id = filed.taskId ?? filed.task!.id;
    let task = await stored(id);
    for (let n = 0; n < 500 && !["completed", "errored", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await stored(id);
    }
    return task;
  };
  /** Rewrite the one run record. */
  const rewriteRecord = async (change: (record: Record<string, unknown>) => Record<string, unknown>) => {
    const [[key, entry]] = Object.entries(await stores.resourceState.getByPrefix("user", userKey, "runs/"));
    await stores.resourceState.set("user", userKey, key!, change(entry!.state as Record<string, unknown>) as never, "any");
  };
  /** The stored task `taskId`, rewritten. */
  const rewriteTask = async (taskId: string, change: (task: Record<string, any>) => Record<string, unknown>) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    const [key, entry] = Object.entries(entries).find(([, e]) => (e.state as { id?: string }).id === taskId)!;
    await stores.resourceState.set("session", conversation, key, change(entry.state as Record<string, any>) as never, "any");
  };
  /** Wait for the stored task `taskId` to end. */
  const settled = async (taskId: string) => {
    let task = await stored(taskId);
    for (let n = 0; n < 500 && !["completed", "errored", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await stored(taskId);
    }
    return task;
  };
  /** The conversation's coding board, as a screen reads it. */
  const board = async () => {
    const answer = await post(["harnesses", "views", "codingBoard"], { userId: "alice", input: { sessionId: conversation } });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return answer.body.output as Array<{ id: string; harness: string | null }>;
  };
  /** File a task in the conversation, and answer it as stored once the filing settled. */
  const file = async (input: Record<string, unknown>) => {
    const filed = (await send(["agent", conversation, "actions", "createTask_tasks"], input)).result?.output as { ok: boolean; taskId?: string; task?: { id: string } };
    expect(filed.ok, JSON.stringify(filed)).toBe(true);
    return stored(filed.taskId ?? filed.task!.id);
  };
  /** Delete the stored task `taskId`, as a user deleting it does. */
  const deleteTask = async (taskId: string) => {
    const entries = await stores.resourceState.getByPrefix("session", conversation, "tasks/");
    const [key] = Object.entries(entries).find(([, e]) => (e.state as { id?: string }).id === taskId)!;
    await stores.resourceState.delete("session", conversation, key, "any");
  };
  /** Release a held task, then run a pass over the board with a task of its own, and wait for `taskId` to end. */
  const release = async (taskId: string) => {
    await rewriteTask(taskId, (task) => ({ ...task, status: "pending" }));
    await fileAndSettle({ goal: "Which rows does the nightly export read?", assignee: "core.coder" });
    return settled(taskId);
  };
  return { stub, other, logs, send, fileAndSettle, rewriteRecord, rewriteTask, settled, board, file, deleteTask, release };
}

describe("a follow-up of a finished coding task, on the harness kit's coder", () => {
  it("continues the root's checkout, branch and coding session, and the session door talks in it afterwards", async () => {
    const { stub, logs, send, fileAndSettle } = await boot();

    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    const followUp = await fileAndSettle({ goal: "Now also skip archived records", followUpOf: root.id });
    expect(followUp.status, JSON.stringify(followUp)).toBe("completed");
    expect(followUp.followUpOf).toBe(root.id);

    const [first, second] = stub.runs;
    expect(stub.runs).toHaveLength(2);
    // The root's checkout, on the root's branch, with the root's commit in place.
    expect(second!.cwd).toBe(first!.cwd);
    expect(logs[1]).toContain(`work of ${first!.session}`);
    expect(git(second!.cwd, "log", "--format=%s")).toContain(`work of ${second!.session}`);
    // The root's coding session, resumed.
    expect(second!.resume).toBe(first!.session);

    // A line typed in the session, every task finished, is talk in the session the follow-up left.
    const talked = await send(["coder", followUp.run.sessionId, "actions", "respond"], { message: "What did you change?" });
    expect(talked.status, JSON.stringify(talked.result ?? talked)).toBe("completed");
    expect(stub.runs).toHaveLength(3);
    expect(stub.runs[2]).toMatchObject({ prompt: "What did you change?", resume: second!.session, cwd: first!.cwd });
  }, 60_000);
  it("runs on the harness its chain froze, resuming the session, whatever its own filing resolves to", async () => {
    const { stub, other, fileAndSettle, rewriteRecord } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    // The chain froze `other`; the follow-up's own filing resolves to its worker's `stub`.
    await rewriteRecord((record) => ({ ...record, frozenHarness: "other" }));
    const followUp = await fileAndSettle({ goal: "Now also skip archived records", followUpOf: root.id });
    expect(followUp.status, JSON.stringify(followUp)).toBe("completed");
    // It continues the chain's run: on the chain's harness, resuming the chain's session.
    expect(stub.runs).toHaveLength(1);
    expect(other.runs).toHaveLength(1);
    expect(other.runs[0]!.resume).toBe(stub.runs[0]!.session);
  }, 60_000);

  it("keeps a follow-up that froze its own mode on it, and its session, though it now reads as the mode its root froze", async () => {
    const { stub, fileAndSettle, rewriteTask, settled } = await boot(twoModes);
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    // The follow-up runs in another mode than its root: its own run, frozen in `second`.
    const followUp = await fileAndSettle({ goal: "Now say what else reads it", followUpOf: root.id, input: { mode: "second" } });
    expect(followUp.status, JSON.stringify(followUp)).toBe("completed");
    expect(stub.runs.map((run) => run.prompt)).toEqual(["first", "second"]);
    // A legacy row naming no mode, so it reads as the default, the mode its root froze; then retried.
    await rewriteTask(followUp.id, ({ output: _output, completedAt: _completedAt, leaseUntil: _leaseUntil, input, ...rest }) => {
      const { mode: _mode, ...unmoded } = input as Record<string, unknown>;
      return { ...rest, input: unmoded, status: "pending" };
    });
    await fileAndSettle({ goal: "Which rows does the nightly export read?", assignee: "core.coder" });
    expect((await settled(followUp.id)).status).toBe("completed");
    // The retry ran in the mode it froze, resuming its own session, never its root's. The task the
    // pass was started with runs in a checkout of its own.
    const ran = JSON.stringify(stub.runs.map((run) => [run.prompt, run.resume]));
    expect(stub.runs.slice(2).filter((run) => run.resume === stub.runs[0]!.session), ran).toEqual([]);
    const retry = stub.runs.slice(2).filter((run) => run.cwd === stub.runs[1]!.cwd);
    expect(retry.length, JSON.stringify(stub.runs.map((run) => [run.prompt, run.resume]))).toBeGreaterThan(0);
    for (const run of retry) expect(run).toMatchObject({ prompt: "second", resume: stub.runs[1]!.session });
  }, 60_000);

  it("shows a queued follow-up on the harness its chain froze, which it will run on", async () => {
    const { fileAndSettle, rewriteRecord, file, board } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    await rewriteRecord((record) => ({ ...record, frozenHarness: "other" }));
    const followUp = await file({ goal: "Now also skip archived records", followUpOf: root.id, held: true });
    // Its own filing resolves to its worker's `stub`; the chain froze `other`.
    expect((await board()).find((entry) => entry.id === followUp.id)).toMatchObject({ harness: "other" });
  }, 60_000);

  it("shows an unstamped follow-up on the harness its chain froze, as its claim reads it", async () => {
    const { fileAndSettle, rewriteRecord, rewriteTask, file, board } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    await rewriteRecord((record) => ({ ...record, frozenHarness: "other" }));
    const followUp = await file({ goal: "Now also skip archived records", followUpOf: root.id, held: true });
    // A row stored before the filing check stamped it: the claim reads it as legacy, in the default mode.
    await rewriteTask(followUp.id, ({ metadata, ...rest }) => {
      const { inputFilledFor: _stamp, ...unstamped } = metadata as Record<string, unknown>;
      return { ...rest, metadata: unstamped };
    });
    expect((await board()).find((entry) => entry.id === followUp.id)).toMatchObject({ harness: "other" });
  }, 60_000);

  it("continues its chain though the follow-up that last wrote the chain's run was deleted", async () => {
    const { stub, fileAndSettle, file, deleteTask, release } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    const first = await fileAndSettle({ goal: "Now also skip archived records", followUpOf: root.id });
    expect(first.status, JSON.stringify(first)).toBe("completed");
    // Queued behind it, then the follow-up that last wrote the run is deleted.
    const second = await file({ goal: "And the deleted ones", followUpOf: root.id, held: true });
    await deleteTask(first.id);
    expect((await release(second.id)).status).toBe("completed");
    // It continues the chain's run: the session the deleted follow-up left.
    const ranSecond = stub.runs.filter((run) => run.cwd === stub.runs[0]!.cwd).slice(2);
    expect(ranSecond.length, JSON.stringify(stub.runs.map((run) => [run.cwd, run.resume]))).toBeGreaterThan(0);
    expect(ranSecond[0]!.resume).toBe(stub.runs[1]!.session);
  }, 60_000);

  it("never adopts what a root filed again under its id froze, for a follow-up of the one deleted, though that one is gone too", async () => {
    const { stub, fileAndSettle, file, rewriteTask, settled, deleteTask, release } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    // A follow-up of this root, held.
    const followUp = await file({ goal: "Now also skip archived records", followUpOf: root.id, held: true });
    // The root is deleted and another filed under its id, which runs (its own run and session), and is deleted in turn.
    await rewriteTask(root.id, ({ output: _output, completedAt: _completedAt, leaseUntil: _leaseUntil, run: _run, ...task }) => ({ ...task, status: "pending", attempts: 0, incarnationId: "a-later-incarnation" }));
    await fileAndSettle({ goal: "Which rows does the nightly export read?", assignee: "core.coder" });
    expect((await settled(root.id)).status).toBe("completed");
    const refiled = stub.runs.filter((run) => run.cwd === stub.runs[0]!.cwd).at(-1)!;
    await deleteTask(root.id);
    expect((await release(followUp.id)).status).toBe("completed");
    // The follow-up was filed against the deleted root, not the one filed again: it starts fresh.
    const ranFollowUp = stub.runs.filter((run) => run.cwd === stub.runs[0]!.cwd && run !== refiled && stub.runs.indexOf(run) > stub.runs.indexOf(refiled));
    expect(ranFollowUp.length, JSON.stringify(stub.runs.map((run) => [run.cwd, run.resume]))).toBeGreaterThan(0);
    for (const run of ranFollowUp) expect(run.resume).not.toBe(refiled.session);
  }, 60_000);

  it("never adopts a chain record for a follow-up stored before chains were recorded, nor a chain record stored before: each starts fresh", async () => {
    const { stub, fileAndSettle, file, rewriteTask, rewriteRecord, release } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    // A follow-up stored before it carried the chain it follows.
    const legacy = await file({ goal: "Now also skip archived records", followUpOf: root.id, held: true });
    await rewriteTask(legacy.id, ({ followUpOfIncarnationId: _chain, ...task }) => task);
    expect((await release(legacy.id)).status).toBe("completed");
    expect(stub.runs.filter((run) => run.cwd === stub.runs[0]!.cwd)[1]!.resume).toBeNull();
    // A chain record stored before records carried their chain: a follow-up filed now doesn't take it either.
    await rewriteRecord(({ chainRoot: _root, chainRootIncarnationId: _incarnation, ...record }) => ({ ...record, taskId: root.id, incarnationId: root.incarnationId }));
    const later = await file({ goal: "And the deleted ones", followUpOf: root.id, held: true });
    expect((await release(later.id)).status).toBe("completed");
    expect(stub.runs.filter((run) => run.cwd === stub.runs[0]!.cwd)[2]!.resume).toBeNull();
  }, 60_000);

  it("never adopts what a root deleted and filed again under its id froze: its follow-up starts fresh", async () => {
    const { stub, other, fileAndSettle, rewriteRecord, rewriteTask } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    // The deleted root's record, frozen on `other`, should it be taken.
    await rewriteRecord((record) => ({ ...record, frozenHarness: "other" }));
    // The root is deleted and another filed under its id, a new incarnation, before it ran and wrote its own record.
    await rewriteTask(root.id, (task) => ({ ...task, incarnationId: "a-later-incarnation" }));
    const followUp = await fileAndSettle({ goal: "Now also skip archived records", followUpOf: root.id });
    expect(followUp.status, JSON.stringify(followUp)).toBe("completed");
    // Not this chain's run: the follow-up freezes its own settings, on its worker's `stub`, and starts fresh.
    expect(other.runs).toHaveLength(0);
    expect(stub.runs).toHaveLength(2);
    expect(stub.runs[1]!.resume).toBeNull();
  }, 60_000);

  it("never adopts a frozen record under the chain's key that no task of the chain wrote", async () => {
    const { stub, other, fileAndSettle, rewriteRecord } = await boot();
    const root = await fileAndSettle({ goal: "Add the export", assignee: "core.coder" });
    expect(root.status, JSON.stringify(root)).toBe("completed");
    // The record under the chain's key names a task outside the chain, frozen on `other`.
    await rewriteRecord((record) => ({ ...record, taskId: "task_outside_the_chain", chainRoot: "task_outside_the_chain", chainRootIncarnationId: "its-own", frozenHarness: "other" }));
    const followUp = await fileAndSettle({ goal: "Now also skip archived records", followUpOf: root.id });
    expect(followUp.status, JSON.stringify(followUp)).toBe("completed");
    // Not this run's: the follow-up freezes its own settings, on its worker's `stub`, and starts fresh.
    expect(other.runs).toHaveLength(0);
    expect(stub.runs).toHaveLength(2);
    expect(stub.runs[1]!.resume).toBeNull();
  }, 60_000);
});

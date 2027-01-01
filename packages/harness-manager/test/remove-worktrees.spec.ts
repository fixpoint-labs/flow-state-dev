/**
 * Worktrees of ended coding tasks, removed as other tasks end.
 *
 * Why it matters: every coding run leaves a full checkout behind, and nothing
 * else takes one back, so they fill the disk. But a removal can't be undone:
 * one that took work nobody else holds, or a task still going, would cost more
 * than the disk. So a finished one goes, everything else stays, and the task
 * goes on afterwards as if its worktree had never left: same place, same
 * commits, same coding session.
 *
 * Git is real, and so is the origin the merges are read from.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import type { Harness } from "@flow-state-dev/core/harness";
import { harnessStub } from "../src/harness-stub";
import { harnesses } from "../src/kit";
import { seedRepo, workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const worker = (name: string, extra: string) => `---\nname: ${name}\ndescription: ${name}.\n${extra}---\nYou are ${name}.`;

function team(root: string): string {
  const dir = join(root, "workforce");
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


async function boot(afterMs: number | "never" = 0) {
  const root = mkdtempSync(join(tmpdir(), "fsd-remove-worktrees-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  git(repo, "checkout", "-q", "-B", "main");
  git(root, "clone", "-q", "--bare", repo, "origin.git");
  git(repo, "remote", "set-url", "origin", `file://${join(root, "origin.git")}`);
  git(repo, "fetch", "-q", "origin");
  // A mockup folder and an install are both ignored, as in a real repository: git can't tell them apart.
  writeFileSync(join(repo, ".git", "info", "exclude"), "/ideas\nnode_modules\n", { flag: "a" });
  // What a run does, by a word in its goal.
  const stub = harnessStub({
    finalMessage: "done",
    duringRun: (run) => {
      // Files git ignores (the repository's info/exclude below): a run's mockup, and what an install writes.
      if (run.prompt.includes("MOCKUP")) {
        mkdirSync(join(run.cwd, "ideas"), { recursive: true });
        writeFileSync(join(run.cwd, "ideas", "home.html"), "<h1>a design idea</h1>\n");
      }
      if (run.prompt.includes("INSTALL")) {
        // The host's own files for the run sit in every checkout, ignored, and are not somebody's work.
        mkdirSync(join(run.cwd, ".flow-state", "data", "harness-manager"), { recursive: true });
        writeFileSync(join(run.cwd, ".flow-state", "data", "harness-manager", "ask.json"), "{}\n");
        mkdirSync(join(run.cwd, "node_modules", "left-pad"), { recursive: true });
        writeFileSync(join(run.cwd, "node_modules", "left-pad", "index.js"), "module.exports = 1;\n");
      }
      if (run.prompt.includes("COMMIT") || run.prompt.includes("LEAVE")) writeFileSync(join(run.cwd, `${run.session}.txt`), `${run.session}\n`);
      if (!run.prompt.includes("COMMIT")) return;
      git(run.cwd, "add", ".");
      git(run.cwd, "-c", "user.email=stub@example.test", "-c", "user.name=Stub", "commit", "-q", "-m", `work of ${run.session}`);
    },
  });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  const forgotten: string[] = [];
  const workspace = localRepoWorkspaceHost({ root: join(root, "runs"), repo, baseRef: "origin/main", onRemoved: [async ({ cwd }) => (forgotten.push(cwd), [])] });
  const state = createFlowState({
    kits: [harnesses({ workspace, ...(afterMs === "never" ? {} : { removeWorktrees: { afterMs } }) }), workforce()],
    folders: workforceFolders(team(root)),
    fill: { [harnesses.slots.harnesses]: [harness] },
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
  const send = async (path: string[], input: Record<string, unknown>) => {
    const sent = await post(path, { userId: "alice", input });
    expect(sent.status, JSON.stringify(sent.body)).toBe(202);
    for (let n = 0; n < 500 && (await stores.request.get(sent.body.request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    return (await stores.request.get(sent.body.request.id))!;
  };
  const conversation = (await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } })).body.session.id as string;
  const taskEntries = async () => Object.entries(await stores.resourceState.getByPrefix("session", conversation, "tasks/"));
  const stored = async (id: string) => (await taskEntries()).map(([, entry]) => entry.state as Record<string, any>).find((task) => task.id === id)!;
  /** Every sweep asked for so far has ended. */
  const swept = async (count: number) => {
    for (let n = 0; n < 500; n++) {
      const sweeps = (await stores.request.list({})).filter((request) => request.actionName === "removeFinishedWorktrees");
      if (sweeps.length >= count && sweeps.every((request) => request.status !== "in_progress")) {
        expect(sweeps.map((request) => request.status)).toEqual(sweeps.map(() => "completed"));
        return;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("the sweep never ended");
  };
  let ended = 0;
  /** File a task, wait for it and the sweep its ending asked for, and answer it with the worktree it ran in. */
  const run = async (input: Record<string, unknown>) => {
    const filed = (await send(["agent", conversation, "actions", "createTask_tasks"], { ...(input.followUpOf === undefined ? { assignee: "core.coder" } : {}), ...input })).result?.output as { ok: boolean; taskId?: string; task?: { id: string } };
    expect(filed.ok, JSON.stringify(filed)).toBe(true);
    const id = filed.taskId ?? filed.task!.id;
    let task = await stored(id);
    for (let n = 0; n < 750 && !["done", "failed", "cancelled"].includes(task.status); n++) {
      await new Promise((r) => setTimeout(r, 20));
      task = await stored(id);
    }
    expect(task.status, JSON.stringify(task)).toBe("done");
    if (afterMs !== "never") await swept(++ended);
    const last = stub.runs.at(-1)!;
    return { task, cwd: last.cwd, session: last.session, branch: task.output.branch as string };
  };
  /** Merge `branch` into origin's main with a merge commit, as a merged pull request leaves it. */
  const merge = (branch: string) => {
    git(repo, "-c", "user.email=me@example.test", "-c", "user.name=Me", "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, branch);
    git(repo, "push", "-q", "origin", "main");
  };
  const rewriteTask = async (id: string, change: Record<string, unknown>) => {
    const [key, entry] = (await taskEntries()).find(([, taskEntry]) => (taskEntry.state as { id?: string }).id === id)!;
    await stores.resourceState.set("session", conversation, key, { ...(entry.state as object), ...change } as never, "any");
  };
  /** Hand every run record so far to another user. */
  const rewriteOwner = async () => {
    const mine = `alice:~org:${DEFAULT_ORG_ID}`;
    const records = Object.entries(await stores.resourceState.getByPrefix("user", mine, "")).filter(([, entry]) => (entry.state as { workspacePath?: unknown }).workspacePath != null);
    expect(records.length).toBeGreaterThan(0);
    for (const [key, entry] of records) {
      await stores.resourceState.set("user", `bob:~org:${DEFAULT_ORG_ID}`, key, entry.state as never, "any");
      await stores.resourceState.delete("user", mine, key, "any");
    }
  };
  const worktreeEntries = async () =>
    Object.values(await stores.resourceState.getByPrefix("user", `alice:~org:${DEFAULT_ORG_ID}`, "worktrees/")).map((entry) => entry.state as Record<string, unknown>);
  return { stub, repo, run, merge, send, post, rewriteTask, rewriteOwner, worktreeEntries, forgotten };
}

describe("the worktrees of ended coding tasks", () => {
  it("removes one that changed nothing, and a follow-up and a message go on in it as before", async () => {
    const { stub, repo, run, send, worktreeEntries, forgotten } = await boot();
    const asked = await run({ goal: "How does the export work?" });
    expect(existsSync(asked.cwd)).toBe(false);
    expect(await worktreeEntries()).toMatchObject([{ path: asked.cwd, state: "removed" }]);
    // The branch and the agent's conversation stay: they are what the task goes on from.
    expect(git(repo, "branch", "--list", asked.branch)).toContain(asked.branch);
    expect(forgotten).toEqual([]);

    const talked = await send(["coder", asked.task.run.sessionId, "actions", "respond"], { message: "And the import?" });
    expect(talked.status, JSON.stringify(talked)).toBe("completed");
    expect(stub.runs.at(-1)).toMatchObject({ prompt: "And the import?", resume: asked.session, cwd: asked.cwd });
    expect(existsSync(asked.cwd)).toBe(true);
    expect(await worktreeEntries()).toMatchObject([{ path: asked.cwd, state: "ready" }]);

    const followUp = await run({ goal: "Now COMMIT a note on it", followUpOf: asked.task.id });
    expect(followUp).toMatchObject({ cwd: asked.cwd, branch: asked.branch });
    // Its commit is nowhere but its branch, so this one stays.
    expect(existsSync(asked.cwd)).toBe(true);
  }, 60_000);

  it("keeps unmerged commits until they merge, then its changes still read and its follow-up has them", async () => {
    const { stub, run, merge, post } = await boot();
    const work = await run({ goal: "COMMIT the export" });
    expect(existsSync(work.cwd)).toBe(true);
    const changes = async () => {
      const read = await post(["coder", work.task.run.sessionId, "views", "changes"], { userId: "alice", input: {} });
      expect(read.status, JSON.stringify(read.body)).toBe(200);
      return read.body.output;
    };
    const before = await changes();
    expect(before.diff).toMatchObject({ fileCount: 1, verified: true });

    merge(work.branch);
    await run({ goal: "What is left?" });
    expect(existsSync(work.cwd)).toBe(false);
    expect(await changes()).toEqual(before);

    const next = await run({ goal: "COMMIT the import too", followUpOf: work.task.id });
    expect(next.cwd).toBe(work.cwd);
    expect(stub.runs.at(-1)!.resume).toBe(work.session);
    expect(git(next.cwd, "log", "--format=%s")).toContain(`work of ${work.session}`);
  }, 60_000);

  it("keeps one with uncommitted files", async () => {
    const { run } = await boot();
    const left = await run({ goal: "LEAVE a file" });
    await run({ goal: "Anything else?" });
    expect(existsSync(left.cwd)).toBe(true);
  }, 60_000);

  it("keeps one holding a hand-made ignored file, and removes one holding only what an install wrote", async () => {
    const { run } = await boot();
    // Git sees neither as a change, and both would go with the worktree. Only the mockup is somebody's work.
    const mockup = await run({ goal: "Sketch a MOCKUP of the home page" });
    expect(existsSync(join(mockup.cwd, "ideas", "home.html"))).toBe(true);
    const installed = await run({ goal: "INSTALL the dependencies" });
    expect(existsSync(installed.cwd)).toBe(false);
    expect(existsSync(mockup.cwd)).toBe(true);
    // It stays kept by later sweeps too, not only the one its own ending asked for.
    await run({ goal: "What is left?" });
    expect(existsSync(join(mockup.cwd, "ideas", "home.html"))).toBe(true);
  }, 60_000);

  it("keeps one whose task is open again, though its work merged and nothing runs in it", async () => {
    const { run, merge, rewriteTask } = await boot();
    const work = await run({ goal: "COMMIT the export" });
    merge(work.branch);
    await rewriteTask(work.task.id, { status: "running", completedAt: undefined, leaseUntil: Date.now() + 3_600_000 });
    await run({ goal: "What is left?" });
    expect(existsSync(work.cwd)).toBe(true);
    await rewriteTask(work.task.id, { status: "done", completedAt: Date.now(), leaseUntil: undefined });
    await run({ goal: "And now?" });
    expect(existsSync(work.cwd)).toBe(false);
  }, 60_000);

  it("keeps one that ended less than the wait ago", async () => {
    const { run, rewriteTask } = await boot(60_000);
    const asked = await run({ goal: "How does the export work?" });
    await run({ goal: "And the import?" });
    expect(existsSync(asked.cwd)).toBe(true);
    await rewriteTask(asked.task.id, { completedAt: Date.now() - 61_000 });
    await run({ goal: "And the rest?" });
    expect(existsSync(asked.cwd)).toBe(false);
  }, 60_000);

  it("keeps one a follow-up still waits to work in", async () => {
    const { run, merge, rewriteTask } = await boot();
    const work = await run({ goal: "COMMIT the export" });
    const waiting = await run({ goal: "Look it over", followUpOf: work.task.id });
    merge(work.branch);
    // As a follow-up that hasn't started: no run of its own yet, only the task it follows.
    await rewriteTask(waiting.task.id, { status: "waiting", completedAt: undefined, run: undefined, output: undefined });
    await run({ goal: "What is left?" });
    expect(existsSync(work.cwd)).toBe(true);
  }, 60_000);

  it("keeps another user's, whatever that user's own next task would say", async () => {
    const { run, merge, rewriteOwner } = await boot();
    const work = await run({ goal: "COMMIT the export" });
    merge(work.branch);
    // The run record is what says whose it is.
    await rewriteOwner();
    await run({ goal: "What is left?" });
    expect(existsSync(work.cwd)).toBe(true);
  }, 60_000);

  it("removes nothing in an app that didn't ask for it", async () => {
    const { run } = await boot("never");
    const asked = await run({ goal: "How does the export work?" });
    await run({ goal: "And the import?" });
    expect(existsSync(asked.cwd)).toBe(true);
  }, 60_000);
});

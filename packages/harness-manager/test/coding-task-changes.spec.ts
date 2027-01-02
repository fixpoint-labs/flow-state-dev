/**
 * What a finished coding task changed, for somebody who judges it. Real git, a real coder and a
 * real board: what's read is what was committed, whatever the run said, and never only a part of it.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { defineFlow } from "@flow-state-dev/core";
import type { Harness } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { workforce } from "@flow-state-dev/workforce/kit";
import { harnessStub } from "../src/harness-stub";
import { codingTaskChanges, harnesses } from "../src/kit";
import { seedRepo, workforceFolders } from "./fixtures";

const states: FlowState[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** One task whose run leaves `files` in its checkout, committed or not. Answers what the block reads of it, before and after `then`. */
async function changesOf(files: Record<string, string>, options: { commit?: boolean; then?: (at: { repo: string; cwd: string; branch: string }) => void } = {}) {
  const root = mkdtempSync(join(tmpdir(), "fsd-task-changes-"));
  dirs.push(root);
  const repo = join(root, "repo");
  mkdirSync(repo);
  seedRepo(repo);
  for (const [name, text] of [["lead", "delegates:\n  - core.coder\n"], ["coder", "flow: coder\nharness: stub\n"]] as const) {
    mkdirSync(join(root, "workforce/teams/core/workers", name), { recursive: true });
    writeFileSync(join(root, "workforce/teams/core/workers", name, "WORKER.md"), `---\nname: ${name}\ndescription: ${name}.\n${text}---\nYou are ${name}.`);
  }
  const stub = harnessStub({
    finalMessage: "I changed everything you asked for.",
    duringRun: (run) => {
      for (const [path, text] of Object.entries(files)) writeFileSync(join(run.cwd, path), text);
      if (options.commit === false || Object.keys(files).length === 0) return;
      git(run.cwd, "add", ".");
      git(run.cwd, "-c", "user.email=stub@example.test", "-c", "user.name=Stub", "commit", "-q", "-m", "Say hello");
    },
  });
  const harness: Harness = { id: "stub", label: "Stub", agent: stub.slot, readiness: async () => ({ ready: true }), pass: [] };
  const stores = inMemoryStores();
  const state = createFlowState({
    kits: [harnesses({ workspace: localRepoWorkspaceHost({ root: join(root, "runs"), repo, baseRef: "main" }) }), workforce()],
    folders: workforceFolders(join(root, "workforce")),
    fill: { [harnesses.slots.harnesses]: [harness] },
    flows: [defineFlow({ kind: "reader", actions: { read: { block: codingTaskChanges() } } } as never)({ id: "reader" }) as never],
    stores: { default: { primary: stores } },
  });
  states.push(state);
  await state.ready();
  const router = await state.getRouter();
  const kept = (await state.getRuntime()).stores;
  const post = async (path: string[], body: unknown) => {
    const res = await router.POST(new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: { path } });
    return (await res.json()) as any;
  };
  const send = async (path: string[], input: unknown) => {
    const { request } = await post(path, { userId: "alice", input });
    for (let n = 0; n < 500 && (await kept.request.get(request.id))?.status === "in_progress"; n++) await new Promise((r) => setTimeout(r, 10));
    const ended = (await kept.request.get(request.id))!;
    expect(ended.status, JSON.stringify(ended)).toBe("completed");
    return ended.result?.output as any;
  };
  const conversation = (await post(["agent", "sessions"], { userId: "alice", state: { workerId: "core.lead" } })).session.id as string;
  await send(["agent", conversation, "actions", "createTask_tasks"], { assignee: "core.coder", goal: "Say hello" });
  let task: any;
  for (let n = 0; n < 750 && task?.status !== "done"; n++) {
    await new Promise((r) => setTimeout(r, 20));
    [task] = Object.values(await kept.resourceState.getByPrefix("session", conversation, "tasks/")).map((entry) => entry.state);
  }
  expect(task?.status, JSON.stringify(task)).toBe("done");
  const reader = (await post(["reader", "sessions"], { userId: "alice" })).session.id as string;
  const read = (output: unknown = task.output) => send(["reader", reader, "actions", "read"], { task: task.id, session: conversation, assignee: "core.coder", output });
  const before = await read();
  options.then?.({ repo, cwd: stub.runs.at(-1)!.cwd, branch: task.output.branch });
  return { before, after: options.then === undefined ? before : await read(), read };
}

it("is every file's patch and the commits, and still is once its worktree is gone", async () => {
  const { before, after } = await changesOf({ "hello.txt": "hello\n", "bye.txt": "bye\n" }, { then: ({ repo, cwd }) => git(repo, "worktree", "remove", "--force", cwd) });
  expect(before.changes).toContain("- Say hello");
  expect(before.changes).toContain("+hello");
  expect(before.changes).toContain("+bye");
  expect(before.changes).not.toContain("I changed everything");
  expect(after).toEqual(before);
});

it("says no file changed when nothing was committed, whatever the run said", async () => {
  expect((await changesOf({ "hello.txt": "hello\n" }, { commit: false })).before.changes).toContain("No file changed.");
});

it("is refused when it can't be read whole", async () => {
  expect((await changesOf({ "long.txt": "a line of text\n".repeat(10_000) })).before.failed).toContain("long.txt is too long");
  const gone = await changesOf({ "hello.txt": "hello\n" }, { then: ({ repo, cwd, branch }) => (git(repo, "worktree", "remove", "--force", cwd), git(repo, "branch", "-D", branch)) });
  expect(gone.after.failed).toContain("couldn't read");
});

it("is refused when all of it together is too long", async () => {
  const many = Object.fromEntries(Array.from({ length: 6 }, (_, n) => [`part-${n}.txt`, "a line of text\n".repeat(3_700)]));
  expect((await changesOf(many)).before.failed).toBe("What it changed is too long to be read whole.");
});

it("is nothing for a task that isn't a coding task", async () => {
  const { read } = await changesOf({});
  expect(await read("A written answer.")).toEqual({ changes: null });
  expect(await read({ answer: "A written answer." })).toEqual({ changes: null });
});

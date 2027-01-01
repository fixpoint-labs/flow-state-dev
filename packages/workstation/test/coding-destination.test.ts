// FIX-2297, FIX-3109.
/**
 * A coding task through the lab's own host: where it works and where its commits land, by the
 * folder's settings and by what the task says. The working folder is the user's own checkout, so a run
 * that landed anywhere else than it was told would change files, or a branch, the user didn't offer.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { codingBoardViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { ModelsByHarness } from "@flow-state-dev/harness-manager/kit";
import { openHost, scratch } from "./scripted-host.ts";

const LEAD = "teammates.chief-of-staff";
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** File a coding task from Lead's conversation with `input`, and answer its entry on the coding board once it ends or asks. */
async function coded(settings: { codingWorkIn?: "current-branch"; codingLandOn?: "local-branch"; codingModels?: ModelsByHarness }, input?: Record<string, unknown>) {
  const s = scratch(true);
  const host = await openHost(s, { on: true, repository: s.work }, {}, { scriptedHarnessStepMs: 1, ...settings });
  const session = await host.workforce.ensureWorkerSession({ worker: LEAD });
  const filed = await host.client.flow(session.flowKind).send(
    "createTask_tasks",
    { goal: "Note the task", assignee: "teammates.codex", ...(input === undefined ? {} : { input }) },
    { sessionId: session.id },
  );
  const { output } = (await filed.result()) as { output: { ok: boolean; taskId?: string; task?: { id: string } } };
  expect(output.ok, JSON.stringify(output)).toBe(true);
  const id = output.taskId ?? output.task!.id;
  let task: CodingBoardTask | undefined;
  for (let n = 0; n < 800; n += 1) {
    const board = (await host.client.view(codingBoardViewRef(), { sessionId: session.id })).value;
    task = board.find((entry) => entry.id === id);
    if (task !== undefined && (task.asks.length > 0 || ["done", "failed", "errored"].includes(task.status))) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return { work: s.work, task: task! };
}

describe("a coding task in Workstation", () => {
  it("works on a branch of its own by default, and leaves the user's branch alone", async () => {
    const { work, task } = await coded({});
    expect(task.error).toBeNull();
    expect(task.destination).toEqual({ workIn: "worktree", landOn: "pull-request", pullRequest: null });
    expect(git(work, "log", "--format=%s", "main")).toBe("init");
    expect(git(work, "log", "--format=%s", "--branches=workstation/*")).toContain("scripted run");
  }, 60_000);

  it("commits on the branch the user has checked out when the folder's setting says so", async () => {
    const { work, task } = await coded({ codingWorkIn: "current-branch" });
    expect(task.error).toBeNull();
    expect(task.destination).toEqual({ workIn: "current-branch", landOn: null, pullRequest: null });
    expect(git(work, "log", "--format=%s", "main").split("\n")).toEqual(["scripted run: note the task", "init"]);
    expect(git(work, "status", "--porcelain")).toBe("");
  }, 60_000);

  // FIX-3520.
  it("runs on the model the folder's settings choose for how much it takes", async () => {
    const { task } = await coded({ codingModels: { codex: { default: "codex-m1", complex: "codex-m2" } } }, { complexity: "complex" });
    expect(task.error).toBeNull();
    // The scripted coder says in its answer which model it was handed.
    expect(JSON.stringify(task)).toContain("model codex-m2");
  }, 60_000);

  it("goes by what the task says over the folder's setting", async () => {
    const { work, task } = await coded({ codingWorkIn: "current-branch" }, { workIn: "worktree", landOn: "local-branch" });
    expect(task.destination).toEqual({ workIn: "worktree", landOn: "local-branch", pullRequest: null });
    expect(git(work, "log", "--format=%s", "main")).toBe("init");
  }, 60_000);
});

// FIX-3462.
/**
 * What a teammate names is the teammate's idea, not the user's: a place wider than the folder's own
 * setting reaches the user's branch, or GitHub, only once the user said yes.
 */
describe("a coding task a teammate files", () => {
  /** Have Lead file one with `input` on a turn of its own, and answer its entry once it ended, or asks. */
  async function filed(settings: { codingWorkIn?: "current-branch"; codingLandOn?: "local-branch" }, input?: Record<string, unknown>) {
    const s = scratch(true);
    const args = { goal: "Note the task", assignee: "teammates.codex", ...(input === undefined ? {} : { input }) };
    const host = await openHost(s, { on: true, repository: s.work }, { [LEAD]: { toolName: "createTask", args } }, { scriptedHarnessStepMs: 1, ...settings });
    await host.say(LEAD, "Do the work.");
    const session = await host.workforce.ensureWorkerSession({ worker: LEAD });
    const settled = async (done: (task: CodingBoardTask) => boolean) => {
      let task: CodingBoardTask | undefined;
      for (let n = 0; n < 800; n += 1) {
        [task] = (await host.client.view(codingBoardViewRef(), { sessionId: session.id })).value;
        if (task !== undefined && done(task)) break;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      expect(task, host.results.join("\n")).toBeDefined();
      return task!;
    };
    const ran = (task: CodingBoardTask) => ["done", "failed", "errored", "cancelled"].includes(task.status);
    const task = await settled((entry) => ran(entry) || entry.asks.length > 0);
    const answer = async (done: boolean) => {
      const sent = await host.client.flow(session.flowKind).send("updateTask_tasks", { id: task.id, answers: task.asks[0]!.id, done }, { sessionId: session.id });
      expect(((await sent.result()) as { output: { ok: boolean } }).output).toMatchObject({ ok: true });
      return settled((entry) => ran(entry) || (entry.asks.length > 0 && entry.asks[0]!.id !== task.asks[0]!.id));
    };
    return { work: s.work, task, answer };
  }
  const asked = (task: CodingBoardTask) => task.asks.map((hold) => (hold.ask.kind === "approval" ? hold.ask.prompt : hold.ask.kind));
  const runs = (work: string) => git(work, "log", "--format=%s", "--branches").split("\n").filter((subject) => subject.startsWith("scripted run"));

  it.each([
    ["the user's current branch", {}, { workIn: "current-branch" }, /work in your current branch/],
    ["a pull request, where work stays on a local branch", { codingLandOn: "local-branch" as const }, { landOn: "pull-request" }, /open a pull request/],
    ["a pull request, where work stays in the current branch", { codingWorkIn: "current-branch" as const }, { landOn: "pull-request" }, /open a pull request/],
    ["a pull request the app can't tell is the user's", {}, { pullRequest: 4 }, /pull request #4/],
  ])("waits for the user's yes before it goes to %s", async (_place, settings, input, prompt) => {
    const { work, task } = await filed(settings, input);
    expect(task.status).toBe("waiting");
    expect(asked(task)).toEqual([expect.stringMatching(prompt)]);
    expect(runs(work)).toEqual([]);
  }, 60_000);

  it.each([
    ["the folder's own place", {}, undefined],
    ["a local branch, which is more private", {}, { landOn: "local-branch" }],
    ["the current branch, where that is the folder's own", { codingWorkIn: "current-branch" as const }, { workIn: "current-branch" }],
  ])("starts at once in %s", async (_place, settings, input) => {
    const { work } = await filed(settings, input);
    expect(runs(work)).toHaveLength(1);
  }, 60_000);

  it("commits on the user's branch once they say yes", async () => {
    const { work, task, answer } = await filed({}, { workIn: "current-branch" });
    const after = await answer(true);
    expect(after.error).toBeNull();
    expect(after.destination).toEqual({ workIn: "current-branch", landOn: null, pullRequest: null });
    expect(git(work, "log", "--format=%s", "main").split("\n")).toEqual(["scripted run: note the task", "init"]);
    expect(after.id).toBe(task.id);
  }, 60_000);

  it("never runs once they say no", async () => {
    const { work, answer } = await filed({}, { workIn: "current-branch" });
    expect((await answer(false)).status).toBe("cancelled");
    expect(runs(work)).toEqual([]);
  }, 60_000);
});

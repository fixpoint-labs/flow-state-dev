// FIX-2297, FIX-3109.
/**
 * A coding task through the lab's own host: where it works and where its commits land, by the
 * folder's settings and by what the task says. The working folder is the user's own checkout, so a run
 * that landed anywhere else than it was told would change files, or a branch, the user didn't offer.
 */
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { codingBoardViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { openHost, scratch } from "./scripted-host.ts";

const LEAD = "teammates.chief-of-staff";
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** File a coding task from Lead's conversation with `input`, and answer its entry on the coding board once it ends or asks. */
async function coded(settings: { codingWorkIn?: "current-branch"; codingLandOn?: "local-branch" }, input?: Record<string, unknown>) {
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

  it("goes by what the task says over the folder's setting", async () => {
    const { work, task } = await coded({ codingWorkIn: "current-branch" }, { workIn: "worktree", landOn: "local-branch" });
    expect(task.destination).toEqual({ workIn: "worktree", landOn: "local-branch", pullRequest: null });
    expect(git(work, "log", "--format=%s", "main")).toBe("init");
  }, 60_000);
});

// FIX-2379, FIX-3301.
/**
 * The task-row view (`taskView`): its status is the stored one, in the
 * words apps show, and *waiting on you* is read from its holds.
 *
 * The bug it exists to remove is a screen keeping its own mapping of stored
 * words, and a row that waits on the user reading as anything else. So the
 * cases that matter are each stored status read unchanged, and a waiting
 * row with an open user hold against one waiting on something else.
 */
import { describe, expect, it } from "vitest";
import { inboxItems, suspensionHoldId, taskView, type TaskViewInput } from "../src/inbox";
import type { TaskHold } from "../src/tasks";

const BOARD = "s_desk.tasks";

const question = (id = "q1", prompt = "Which region?"): TaskHold => ({
  id,
  actor: "user",
  openedAt: 200,
  source: { kind: "task", closedBy: [{ by: "answer" }] },
  ask: { kind: "question", prompt },
});

const stop = (requestId: string, suspensionId: string, openedAt = 100): TaskHold => ({
  id: suspensionId,
  actor: "user",
  openedAt,
  source: { kind: "suspension", requestId, suspensionId },
  ask: { kind: "review", prompt: "Review the run's changes", title: "Review" },
});

const children: TaskHold = {
  id: "board:children",
  actor: "system",
  openedAt: 150,
  source: { kind: "board" },
  ask: { kind: "children", prompt: "Waits on work it filed." },
};

const row = (over: Partial<TaskViewInput> = {}): TaskViewInput => ({
  board: BOARD,
  id: "t1",
  title: "Fix the export",
  goal: "Fix the export button",
  assignee: "desk.coder",
  status: "running",
  ...over,
});

describe("taskView: the stored status is the one a person sees", () => {
  it.each(["queued", "running", "waiting", "done", "failed", "cancelled"] as const)("a %s row reads %s, with no mapping", (status) => {
    expect(taskView(row({ status })).status).toBe(status);
  });

  it("keeps a stored word it doesn't know as stored, never hidden", () => {
    expect(taskView(row({ status: "paused" }))).toMatchObject({ status: "paused" });
  });
});

describe("taskView: waiting on you is read from the holds", () => {
  it("a waiting row holding a question is waiting on you, with the question", () => {
    const view = taskView(row({ status: "waiting", holds: [question()] }));
    expect(view.status).toBe("waiting");
    expect(view.hold?.ask).toMatchObject({ kind: "question", prompt: "Which region?" });
  });

  it("a waiting row on its open children waits, but not on you", () => {
    expect(taskView(row({ status: "waiting", holds: [children] }))).toMatchObject({ status: "waiting", hold: null, holds: [] });
  });

  it("is no longer waiting on you once the question is answered", () => {
    const answered = { holds: [question()], steers: [{ id: "st1", answers: "q1" }] };
    expect(taskView(row({ status: "queued", ...answered }))).toMatchObject({ status: "queued", hold: null });
  });

  it("does not wait on the user for a system hold", () => {
    const system: TaskHold = { ...question(), actor: "system" };
    expect(taskView(row({ holds: [system] }))).toMatchObject({ status: "running", hold: null });
  });

  it("is terminal on a terminal row, whatever a stale hold says", () => {
    const view = taskView(row({ status: "done", holds: [question()] }));
    expect(view).toMatchObject({ status: "done", hold: null, holds: [] });
  });

  it("names the oldest open hold, and lists them all oldest first", () => {
    const view = taskView(row({ status: "waiting", run: { sessionId: "run_t1", requestId: "req_t1" }, holds: [question(), stop("req_t1", "sus_1", 100)] }));
    expect(view.hold?.ask).toMatchObject({ kind: "review", title: "Review" });
    expect(view.holds.map((hold) => hold.id)).toEqual([suspensionHoldId("req_t1", "sus_1"), "q1"]);
  });

  it("without the Inbox's holds, says it can't be answered from here", () => {
    expect(taskView(row({ holds: [question()] })).hold?.answerable).toBe(false);
  });

  it("takes the Inbox item's holds when given: a stop found in the open run before the row records it", () => {
    const r = row({ run: { sessionId: "run_t1", requestId: "req_t1" }, holds: [], holder: { sessionId: "s_desk", action: "updateTask_tasks" } });
    const [item] = inboxItems({
      rows: [r],
      suspensions: [{ sessionId: "run_t1", flowId: "coder", requestId: "req_t1", suspensionId: "sus_9", kind: "review", prompt: "Look?", since: 300, detail: { branch: "fix/export" } }],
      flowOf: () => "coder",
    });
    expect(taskView(r).hold).toBeNull();
    const view = taskView(r, item!.holds);
    expect(view.hold).toMatchObject({ ask: { kind: "review", prompt: "Look?" }, answerable: true, detail: { branch: "fix/export" } });
  });
});

describe("taskView: what else a screen draws", () => {
  it("carries spend, harness, model and times", () => {
    const spend = {
      requests: [
        {
          requestId: "req_t1",
          settled: [{ source: "claude-code", kind: "harness", inputTokens: 10, outputTokens: 5, runs: 1 }],
          live: null,
          harness: "claude-code",
          harnessModel: "opus",
          model: null,
        },
      ],
    };
    const view = taskView(row({ status: "done", spend: spend as never, createdAt: 1, updatedAt: 4, startedAt: 2, completedAt: 3, error: null, statusNote: "done" }));
    expect(view).toMatchObject({ harness: "claude-code", model: "opus", spend: { inputTokens: 10, outputTokens: 5, live: false }, statusNote: "done" });
    expect(view.times).toEqual({ createdAt: 1, updatedAt: 4, startedAt: 2, completedAt: 3 });
  });

  it("keeps the spend listTasks already folded, rather than folding it again to nothing", () => {
    const published = { harness: "codex", model: "gpt", inputTokens: 7, outputTokens: 3, unreported: false, live: true };
    expect(taskView(row({ spend: published })).spend).toEqual(published);
    expect(taskView(row({ spend: published }))).toMatchObject({ harness: "codex", model: "gpt" });
  });

  it("reads a malformed stored spend as none, never a throw", () => {
    expect(taskView(row({ spend: { requests: "nope" } as never })).spend).toBeNull();
  });

  it("titles a row by its title, else its goal, else its id", () => {
    expect(taskView(row({ title: null })).title).toBe("Fix the export button");
    expect(taskView(row({ title: null, goal: null })).title).toBe("t1");
  });
});

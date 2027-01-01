// @vitest-environment happy-dom
/**
 * What a task's buttons send, and where. Each goes to the board of the
 * conversation that filed the task, through the Inbox client's
 * `board(at)`, on its `"tasks"` collection.
 *
 * Re-run on another coder files the task again with that coder as its
 * assignee, its brief kept and a line naming the task it re-runs, and its
 * model left out: a model belongs to the agent it was named for. Sent
 * anywhere else, or without the old brief, the new task runs with no idea what
 * it replaces, and its result never reaches the conversation that asked for
 * the first.
 */
import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { useTaskActions } from "../src/app";
import { codingTask, TestProvider } from "./stub-server";

/** The board's actions the popup sends, as `useTaskActions` hands them, over `client`. */
function actionsOn(client: Client) {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(TestProvider, { client }, children);
  return renderHook(() => useTaskActions("wks_cos"), { wrapper }).result.current;
}

/**
 * A client that takes every action, answering `answer`, and keeps each one sent.
 * `getTask_tasks` answers with `held`, the task as the board holds it, when given.
 */
function boardClient(answer: Record<string, unknown>, held?: Record<string, unknown>) {
  const sent: Array<{ flow: string; action: string; input: Record<string, unknown>; sessionId: string }> = [];
  const settledOf = ({ action }: (typeof sent)[number]) => ({ status: "completed", output: action === "getTask_tasks" && held !== undefined ? { ok: true, task: held } : answer });
  const client = {
    sessions: {
      get: async (id: string) => ({ id, flowKind: "agent" }),
    },
    flow: (flow: string) => ({
      send: async (action: string, input: Record<string, unknown>, { sessionId }: { sessionId: string }) => {
        const at = sent.push({ flow, action, input, sessionId }) - 1;
        return { id: `req_${at}`, result: async () => settledOf(sent[at]!) };
      },
      // Each action's answer is read by its request id, never by listing the session.
      request: (id: string) => ({
        result: async () => settledOf(sent[Number(id.slice("req_".length))]!),
      }),
    }),
  } as unknown as Client;
  return { client, sent };
}

/** A coding task that ran on Cursor and failed, as the board's `getTask` reads it, its brief whole. */
const failedRow = {
  id: "task_1",
  title: "Fix the typo",
  goal: "Fix the typo in the README's first line.",
  context: "Only line 1: leave the rest of the README alone.",
  assignee: "teammates.cursor",
  input: { model: "composer-2.5" },
  labels: ["docs"],
  priority: 2,
  status: "failed",
  error: "Cursor isn't set up on this machine.",
};
/** The same task as the coding board view lists it: no brief. */
const listed = (fields: Record<string, unknown> = {}) =>
  codingTask({ id: failedRow.id, title: failedRow.title, goal: failedRow.goal, assignee: failedRow.assignee, status: failedRow.status, harness: "cursor", error: failedRow.error, ...fields });

describe("a task's buttons act on the board of the conversation that filed it", () => {
  it("re-run files the task again for the coder asked for: the old brief kept, a line naming the old task, and not the old coder's model", async () => {
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, failedRow);
    const id = await actionsOn(client).rerun(listed(), "teammates.claude-code");

    expect(id).toBe("task_2");
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks", "createTask_tasks"]);
    const filed = sent[1]!;
    expect([filed.flow, filed.sessionId]).toEqual(["agent", "wks_cos"]);
    expect(filed.input).toMatchObject({ goal: failedRow.goal, title: "Fix the typo", labels: ["docs"], priority: 2, assignee: "teammates.claude-code" });
    expect(JSON.stringify(filed.input)).not.toContain("composer-2.5");
    const context = String(filed.input.context);
    expect(context.startsWith(`${failedRow.context}\n\n`)).toBe(true);
    expect(context.slice(failedRow.context.length)).toMatch(/"Fix the typo", which failed on Cursor/);
  });

  // Left out, work asked for on an open pull request would open a second one, or leave the branch it was told to stay on.
  it("re-run goes where the task it re-runs was to go", async () => {
    const goes = async (destination: Record<string, unknown>) => {
      const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, failedRow);
      await actionsOn(client).rerun(listed({ destination }), "teammates.codex");
      return sent.at(-1)!.input.input;
    };
    expect(await goes({ workIn: "worktree", landOn: "pull-request", pullRequest: 12 })).toEqual({ pullRequest: 12 });
    expect(await goes({ workIn: "current-branch", landOn: null, pullRequest: null })).toEqual({ workIn: "current-branch" });
    expect(await goes({ workIn: "worktree", landOn: "local-branch", pullRequest: null })).toEqual({ workIn: "worktree", landOn: "local-branch" });
  });

  it("re-run of a task filed with no brief carries just the line naming it", async () => {
    const { context: _, ...bare } = failedRow;
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, { ...bare, status: "cancelled" });
    await actionsOn(client).rerun(listed({ status: "cancelled", harness: null }), "teammates.codex");
    expect(sent.at(-1)!.input.context).toBe('This re-runs the task "Fix the typo", which was cancelled.');
  });

  it("re-run files nothing when the whole task can't be read", async () => {
    const { client, sent } = boardClient({ ok: false, error: "No task task_1 on this board." });
    await expect(actionsOn(client).rerun(listed(), "teammates.claude-code")).rejects.toThrow(/No task task_1/);
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks"]);
  });

  it("cancel, steer, start and retry go to the same board's own actions", async () => {
    const { client, sent } = boardClient({ ok: true });
    const actions = actionsOn(client);
    await actions.cancel("task_1");
    await actions.steer("task_1", "Only line 1.");
    await actions.start(listed({ id: "task_1", status: "waiting" }));
    await actions.retry("task_1");
    expect(sent.map(({ action, input, sessionId }) => [action, input, sessionId])).toEqual([
      ["updateTask_tasks", { id: "task_1", status: "cancelled" }, "wks_cos"],
      ["updateTask_tasks", { id: "task_1", message: "Only line 1." }, "wks_cos"],
      ["updateTask_tasks", { id: "task_1", status: "queued" }, "wks_cos"],
      ["retryTask_tasks", { id: "task_1" }, "wks_cos"],
    ]);
  });

  it("a refusal shows as the board's own words", async () => {
    const { client } = boardClient({ ok: false, error: 'already_open: task "Fix the typo" (task_2) is this same work for teammates.claude-code' }, failedRow);
    await expect(actionsOn(client).rerun(listed(), "teammates.claude-code")).rejects.toThrow(/^already_open: /);
  });
});

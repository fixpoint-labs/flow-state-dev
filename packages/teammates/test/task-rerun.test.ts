// @vitest-environment happy-dom
/**
 * What a task's buttons send, and where. Each goes to the board of the
 * conversation that filed the task, through the Inbox client's
 * `board(at)`, on its `"tasks"` collection.
 *
 * Re-run on another coder moves the conversation's *Code with* to that
 * harness (workforce's `setSessionFields`, on the conversation), then files
 * the task again for the same worker with its brief kept and a line naming
 * the task it re-runs. The server fills a task's coder from the
 * conversation's pick and drops one a filer sends, so a re-run that only
 * re-filed would run on the old coder again; and one that named the coder in
 * the task would be a second writer of it. Sent anywhere else, or without the
 * old brief, the new task runs with no idea what it replaces, and its result
 * never reaches the conversation that asked for the first.
 */
import { createElement, type ReactNode } from "react";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { useAppClient, useTaskActions } from "../src/app";
import { codingTask, TestProvider } from "./stub-server";

/** The board's actions the popup sends, as `useTaskActions` hands them, over `client`, and the pick the screen holds for the conversation. */
function actionsOn(client: Client) {
  const wrapper = ({ children }: { children: ReactNode }) => createElement(TestProvider, { client }, children);
  const { actions, conversations } = renderHook(() => ({ actions: useTaskActions("wks_cos"), conversations: useAppClient().conversations }), { wrapper }).result.current;
  return { ...actions, shown: () => conversations.pickOf("wks_cos") };
}

/**
 * A client that takes every action, answering `answer`, and keeps each one sent.
 * `getTask_tasks` answers with `held`, the task as the board holds it, when given;
 * `setSessionFields` answers what it wrote, or fails with `refused`.
 */
function boardClient(answer: Record<string, unknown>, held?: Record<string, unknown>, refused?: string) {
  const sent: Array<{ flow: string; action: string; input: Record<string, unknown>; sessionId: string }> = [];
  const settledOf = ({ action, input }: (typeof sent)[number]) =>
    action === "setSessionFields"
      ? refused === undefined
        ? { status: "completed", output: { fields: input.fields } }
        : { status: "failed", error: { message: refused } }
      : { status: "completed", output: action === "getTask_tasks" && held !== undefined ? { ok: true, task: held } : answer };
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
  assignee: "teammates.coder",
  labels: ["docs"],
  priority: 2,
  status: "errored",
  error: "Cursor isn't set up on this machine.",
};
/** The same task as the coding board view lists it: no brief. */
const listed = (fields: Record<string, unknown> = {}) =>
  codingTask({ id: failedRow.id, title: failedRow.title, goal: failedRow.goal, assignee: failedRow.assignee, status: failedRow.status, harness: "cursor", error: failedRow.error, ...fields });

describe("a task's buttons act on the board of the conversation that filed it", () => {
  it("re-run moves the conversation's Code with to the harness asked for, then files the task again: the old brief kept, a line naming the old task, and no coder in it", async () => {
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, failedRow);
    const actions = actionsOn(client);
    const id = await actions.rerun(listed(), "claude-code");

    expect(id).toBe("task_2");
    // The pick is written before the refile, so the server fills the new task from it.
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks", "setSessionFields", "createTask_tasks"]);
    const [, picked, filed] = sent;
    expect([picked!.flow, picked!.sessionId, picked!.input]).toEqual(["agent", "wks_cos", { fields: { codeWith: { harness: "claude-code" } } }]);
    expect([filed!.flow, filed!.action, filed!.sessionId]).toEqual(["agent", "createTask_tasks", "wks_cos"]);
    // Copied as filed, for the same worker; the coder is the server's to fill, never the refile's.
    expect(filed!.input).toMatchObject({ goal: failedRow.goal, title: "Fix the typo", labels: ["docs"], priority: 2, assignee: "teammates.coder" });
    expect(JSON.stringify(filed!.input)).not.toContain("claude-code");
    const context = String(filed!.input.context);
    expect(context.startsWith(`${failedRow.context}\n\n`)).toBe(true);
    expect(context.slice(failedRow.context.length)).toMatch(/"Fix the typo", which failed on Cursor/);
    // The picker shows the conversation's new pick without a reload.
    expect(actions.shown()).toEqual({ harness: "claude-code" });
  });

  it("re-run of a task filed with no brief carries just the line naming it", async () => {
    const { context: _, ...bare } = failedRow;
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, { ...bare, status: "cancelled" });
    await actionsOn(client).rerun(listed({ status: "cancelled", harness: null }), "codex");
    expect(sent.at(-1)!.input.context).toBe('This re-runs the task "Fix the typo", which was cancelled.');
  });

  it("re-run files nothing, and moves no pick, when the whole task can't be read", async () => {
    const { client, sent } = boardClient({ ok: false, error: "No task task_1 on this board." });
    await expect(actionsOn(client).rerun(listed(), "claude-code")).rejects.toThrow(/No task task_1/);
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks"]);
  });

  it("re-run files nothing when the server refuses the pick, and says why: the task would run on the old coder", async () => {
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, failedRow, 'Refused: "codeWith": harness "claude-code" isn\'t one this app has.');
    const actions = actionsOn(client);
    await expect(actions.rerun(listed(), "claude-code")).rejects.toThrow(/isn't one this app has/);
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks", "setSessionFields"]);
    expect(actions.shown()).toBeUndefined();
  });

  it("re-run files nothing when a newer turn's pick won over its own: the task would run on that coder, not the one pressed", async () => {
    // The pick write waits for a turn in flight; a turn sent meanwhile with its own pick keeps it, and the write answers that it wrote nothing.
    const { client, sent } = boardClient({ ok: true, taskId: "task_2" }, failedRow);
    const superseded = { ...client, flow: (flow: string) => ({ ...client.flow(flow), send: async (action: string, input: Record<string, unknown>, at: { sessionId: string }) => {
      const handle = await client.flow(flow).send(action as never, input as never, at as never);
      return action === "setSessionFields" ? { ...handle, result: async () => ({ status: "completed", output: { fields: {} } }) } : handle;
    } }) } as unknown as Client;
    const actions = actionsOn(superseded);
    await expect(actions.rerun(listed(), "claude-code")).rejects.toThrow(/Code with changed.*Nothing was re-run/);
    expect(sent.map((s) => s.action)).toEqual(["getTask_tasks", "setSessionFields"]);
    expect(actions.shown()).toBeUndefined();
  });

  it("cancel, steer, release and retry go to the same board's own actions", async () => {
    const { client, sent } = boardClient({ ok: true });
    const actions = actionsOn(client);
    await actions.cancel("task_1");
    await actions.steer("task_1", "Only line 1.");
    await actions.release("task_1");
    await actions.retry("task_1");
    expect(sent.map(({ action, input, sessionId }) => [action, input, sessionId])).toEqual([
      ["updateTask_tasks", { id: "task_1", status: "cancelled" }, "wks_cos"],
      ["updateTask_tasks", { id: "task_1", message: "Only line 1." }, "wks_cos"],
      ["updateTask_tasks", { id: "task_1", status: "pending" }, "wks_cos"],
      ["retryTask_tasks", { id: "task_1" }, "wks_cos"],
    ]);
  });

  it("a refusal shows as the board's own words", async () => {
    const { client } = boardClient({ ok: false, error: 'already_open: task "Fix the typo" (task_2) is this same work for teammates.coder' }, failedRow);
    await expect(actionsOn(client).rerun(listed(), "claude-code")).rejects.toThrow(/^already_open: /);
  });
});

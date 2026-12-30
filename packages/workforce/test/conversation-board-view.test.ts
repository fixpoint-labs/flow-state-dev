/**
 * The roster flow's `conversationBoard` view: one conversation's board, as a
 * user view reads it across the user's sessions, narrowed to that session in
 * the store's query.
 *
 * Why it matters: a screen of one conversation (Shift Manager's TASKS panel,
 * a task card, a task's screen) reads the board without running on that
 * conversation's session, so it hears a row written from any session, a task
 * session made after it opened included, and never needs the flow that
 * conversation runs on. It must answer that one board, as its own list does,
 * and never another conversation's or another user's.
 *
 * Real engine; the caller is a verified user. Reads the view's answer over
 * the HTTP view route, and what it says it hears.
 */
import { describe, expect, it } from "vitest";
import type { ViewHearing } from "@flow-state-dev/contracts/types/view-hearing";
import { mockGenerator } from "@flow-state-dev/testing";
import { bootBoardHost, messageOf, type BoardHost } from "./conversation-board-harness";
import { CONVERSATION_BOARD_VIEW, ROSTER_FLOW } from "../src/workers/keys";

const quiet = mockGenerator({ script: [{ when: () => true, then: { text: "" } }] });

/** The view as `userId` gets it through the HTTP view route: its answer and what it hears. */
async function boardOf(h: BoardHost, userId: string, sessionId: string) {
  const path = [ROSTER_FLOW, "views", CONVERSATION_BOARD_VIEW];
  const res = await (await h.router()).POST(
    new Request(`http://localhost/api/flows/${path.join("/")}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-user": userId },
      body: JSON.stringify({ userId, input: { sessionId } })
    }),
    { params: { path } }
  );
  const body = (await res.json()) as { output: any[]; hears: ViewHearing[]; error?: unknown };
  expect(res.status, JSON.stringify(body)).toBe(200);
  return body;
}

/** File a held task on `sessionId`'s board as `userId`; its id. */
async function file(h: BoardHost, userId: string, sessionId: string, goal: string): Promise<string> {
  const filed = await h.act(userId, sessionId, "createTask_tasks", { goal, assignee: "eng.tasker", held: true });
  expect(filed.error, messageOf(filed.error)).toBeUndefined();
  return (filed.output as { taskId: string }).taskId;
}

describe("the conversation board view", () => {
  it("answers one conversation's rows as its board lists them, and no other conversation's", async () => {
    const h = bootBoardHost({ agentAnswer: quiet });
    try {
      const first = await h.conversation("alice", "lead");
      const second = await h.conversation("alice", "lead");
      const mine = await file(h, "alice", first, "Export the report as CSV");
      const other = await file(h, "alice", second, "Archive last quarter");

      const { output, hears } = await boardOf(h, "alice", first);
      expect(output.map((task) => [task.id, task.goal, task.status, task.assignee])).toEqual([[mine, "Export the report as CSV", "waiting", "eng.tasker"]]);
      // The same rows the board's own list answers on its session.
      const listed = await h.act("alice", first, "listTasks_tasks", {});
      expect(output).toEqual((listed.output as { tasks: unknown[] }).tasks);
      expect((await boardOf(h, "alice", second)).output.map((task) => task.id)).toEqual([other]);
      // Heard on the owner's change topic, so a row written from any session, one made later included, re-runs it.
      expect(hears.some((hearing) => hearing.topic.resource?.startsWith("/sessions/") === true && hearing.topic.resource.endsWith("/tasks/**"))).toBe(true);
    } finally {
      await h.dispose();
    }
  });

  it("answers another user's conversation as an empty board, never its rows", async () => {
    const h = bootBoardHost({ agentAnswer: quiet });
    try {
      const alices = await h.conversation("alice", "lead");
      await file(h, "alice", alices, "Alice's brief");
      expect((await boardOf(h, "bob", alices)).output).toEqual([]);
      expect((await boardOf(h, "alice", alices)).output).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  });
});

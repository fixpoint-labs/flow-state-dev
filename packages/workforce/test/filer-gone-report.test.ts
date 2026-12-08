// FIX-3145.
/**
 * Deleting a conversation deletes its board and the tasks on it, so a task
 * that fails for good after the delete has no row to end and nothing to
 * report: the Error Reporter is not told. Deleted the way the engine's
 * `DELETE /sessions/:id` does it, never by hand-deleting the record alone.
 *
 * A filer whose record is gone while its board remains is reported from the
 * ending's write (`conversation-board-notices.test.ts`, "a notice that can't land").
 */
import { describe, expect, it, vi } from "vitest";

const reports = vi.hoisted(() => [] as Array<{ taskId: string; from: string }>);
vi.mock("../src/error-reporter/report-owed", async (original) => ({
  ...(await original<typeof import("../src/error-reporter/report-owed")>()),
  sendTaskReport: async (_ctx: unknown, row: { id: string }, _failure: unknown, _board: unknown, from: string) => {
    reports.push({ taskId: row.id, from });
    return "taken" as const;
  }
}));

import { bootBoardHost, messageOf, type BoardHost } from "./conversation-board-harness";

/** Delete a session through the engine's route, as a person deleting the conversation does. */
const deleteSession = async (host: BoardHost, userId: string, sessionId: string) => {
  const path = ["sessions", sessionId];
  const request = new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "DELETE", headers: { "x-user": userId } });
  return (await (await host.router()).DELETE(request, { params: { path } })) as Response;
};

describe("a task that fails for good after its conversation was deleted", () => {
  it("is not reported: the delete discarded its board and the task with it", async () => {
    reports.length = 0;
    const host = bootBoardHost();
    try {
      const conv = await host.conversation("alice", "desk");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "outlives it [slow:150] [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      for (let i = 0; i < 100 && host.runs.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect(host.runs).toHaveLength(1);
      expect((await deleteSession(host, "alice", conv)).status).toBe(204);
      await host.settled();
      // The task's run went on and failed for good...
      const run = (await host.requestsOf(host.runs[0]!.sessionId)).find((request) => request.actionName === "work");
      expect(run?.status).toBe("failed");
      // ...with its row gone, and no report made.
      const taskId = (filed.output as { taskId: string }).taskId;
      const stores = (await host.state.getRuntime()).stores;
      expect(await stores.resourceState.get("session", conv, `tasks/${taskId}`)).toBeUndefined();
      expect(reports).toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});

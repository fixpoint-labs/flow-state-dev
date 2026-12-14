// FIX-3143, FIX-3145.
/**
 * A failed task still needs one report if its notice ages out or a store
 * delete removes only its filer. The engine deletes the board too, leaving
 * no task to end and nothing to report.
 */
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { describe, expect, it, vi } from "vitest";

const reports = vi.hoisted(() => [] as Array<{ taskId: string; from: string; session: string }>);
vi.mock("../src/error-reporter/report-owed", async (original) => ({
  ...(await original<typeof import("../src/error-reporter/report-owed")>()),
  sendTaskReport: async (_ctx: unknown, task: { id: string }, _failure: unknown, board: { session: string }, from: string) => {
    reports.push({ taskId: task.id, from, session: board.session });
    return "taken" as const;
  }
}));

import { bootBoardHost, messageOf, type BoardHost } from "./conversation-board-harness";

/** Delete a session through the engine's route, as a user deleting the conversation does. */
const deleteSession = async (host: BoardHost, userId: string, sessionId: string) => {
  const path = ["sessions", sessionId];
  const request = new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "DELETE", headers: { "x-user": userId } });
  return (await (await host.router()).DELETE(request, { params: { path } })) as Response;
};

describe("a failure the conversation cannot hear", () => {
  it("reports an aged-out notice once from the filing conversation's pass", async () => {
    reports.length = 0;
    const host = bootBoardHost();
    try {
      const conv = await host.conversation("alice", "desk");
      const filing = await host.filingOf("alice", conv);
      const lost = await host.loseDispatches("onTaskSettled");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "unheard [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      const { taskId } = filed.output as { taskId: string };
      await host.settled();
      lost.restore();
      const { partition: _partition, ...taskEntry } = (await host.row("alice", filing, taskId))!;
      const key = "noticeOwed:1:errored";
      expect(taskEntry.metadata?.[key]).toMatchObject({ ending: "errored" });
      await host.writeRow("alice", filing, {
        ...(taskEntry as Task),
        metadata: { ...taskEntry.metadata, [key]: { attempt: 1, ending: "errored", due: 1 } }
      });
      for (let touch = 0; touch < 2; touch++) {
        expect((await host.act("alice", conv, "listTasks_tasks", {})).error).toBeUndefined();
        await host.settled();
      }
      expect((await host.row("alice", filing, taskId))?.metadata?.[key]).toBeNull();
      expect(reports).toEqual([{ taskId, from: "conversation-board-undeliverable", session: conv }]);
    } finally {
      await host.dispose();
    }
  });

  it.each(["record", "conversation"])("reports only if the board survives deletion of the %s", async (deleted) => {
    reports.length = 0;
    const host = bootBoardHost();
    try {
      const conv = await host.conversation("alice", "desk");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "outlives it [slow:150] [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      for (let i = 0; i < 100 && host.runs.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
      expect(host.runs).toHaveLength(1);
      const stores = (await host.state.getRuntime()).stores;
      if (deleted === "record") await stores.session.delete(conv);
      else expect((await deleteSession(host, "alice", conv)).status).toBe(204);
      await host.settled();
      // The task's run went on and failed for good...
      const run = (await host.requestsOf(host.runs[0]!.sessionId)).find((request) => request.actionName === "work");
      expect(run?.status).toBe("failed");
      const taskId = (filed.output as { taskId: string }).taskId;
      const taskEntry = await stores.resourceState.get("session", conv, `tasks/${taskId}`);
      if (deleted === "record") {
        expect(taskEntry?.state.status).toBe("errored");
        expect(reports).toEqual([{ taskId, from: "conversation-board-undeliverable", session: conv }]);
      } else {
        expect(taskEntry).toBeUndefined();
        expect(reports).toEqual([]);
      }
    } finally {
      await host.dispose();
    }
  });
});

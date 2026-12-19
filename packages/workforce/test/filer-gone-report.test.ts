// FIX-3145; FIX-3143.
/**
 * A task that fails for good where no conversation hears it is reported to
 * the Error Reporter once, by Workforce's fill of
 * `orchestration.taskUndeliverable`, naming the board orchestration read the
 * row from:
 *
 * - **gone**: the conversation's record is deleted at store level while its
 *   board remains, and the task's ending can't reach it.
 * - **aged**: its notice is still owed past the host's maximum debt age, and
 *   the conversation's own pass settles it. Birth state there names no board,
 *   which is why the board's own guess once reported nothing.
 * - **deleted**: the engine's `DELETE /sessions/:id` deletes the board and the
 *   tasks on it, so a task that fails after it has no row to end and is not
 *   reported.
 *
 * Each check reads the intake's own records (what the Error Reporter took,
 * and the sender its dispatch names), never whether a fill ran.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ERROR_REPORTER_INTAKE_FLOW, INTAKE_ENTRY } from "../src/error-reporter/keys";
import { bootBoardHost, messageOf, type BoardHost } from "./conversation-board-harness";

/** What the intake took: each occurrence, with the session it ran in. */
type Taken = { occurrence: Record<string, unknown>; session: string };

/** An Error Reporter intake that keeps every occurrence it takes. */
function recordingIntake(taken: Taken[]): FlowInstance {
  const intake = handler({
    name: "recording-intake",
    inputSchema: z.object({ occurrence: z.record(z.string(), z.unknown()) }),
    execute: (input, ctx) => {
      taken.push({ occurrence: input.occurrence, session: ctx.session.identity.id });
      return { decision: "new" };
    }
  });
  const flow = defineFlow({ kind: ERROR_REPORTER_INTAKE_FLOW, actions: {}, internal: { actions: { [INTAKE_ENTRY]: intake } } } as never);
  return (flow as unknown as (options: { id: string }) => FlowInstance)({ id: ERROR_REPORTER_INTAKE_FLOW });
}

/** Each report the intake took: the task, the board's session, and the sender its dispatch names. */
async function reports(host: BoardHost, taken: Taken[]) {
  const out: Array<{ taskId: unknown; session: unknown; from: unknown }> = [];
  for (const sessionId of new Set(taken.map((t) => t.session))) {
    for (const request of await host.requestsOf(sessionId)) {
      if (request.actionName !== INTAKE_ENTRY) continue;
      const occurrence = (request.input as { occurrence: Record<string, unknown> }).occurrence;
      const dispatch = (request.metadata as { dispatch?: { from?: { block?: string } } } | undefined)?.dispatch;
      out.push({ taskId: occurrence.taskId, session: occurrence.session, from: dispatch?.from?.block });
    }
  }
  return out;
}

/** Delete a session through the engine's route, as a user deleting the conversation does. */
const deleteSession = async (host: BoardHost, userId: string, sessionId: string) => {
  const path = ["sessions", sessionId];
  const request = new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "DELETE", headers: { "x-user": userId } });
  return (await (await host.router()).DELETE(request, { params: { path } })) as Response;
};

const waitForRun = async (host: BoardHost, n = 1) => {
  for (let i = 0; i < 200 && host.runs.length < n; i += 1) await new Promise((r) => setTimeout(r, 10));
};

describe("a task that fails for good where no conversation hears it", () => {
  it("gone: its conversation's record deleted, its board kept, is reported once, naming the board", async () => {
    const taken: Taken[] = [];
    const host = bootBoardHost({ plainFlows: { [ERROR_REPORTER_INTAKE_FLOW]: recordingIntake(taken) } });
    try {
      const conv = await host.conversation("alice", "desk");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "outlives it [slow:150] [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      await waitForRun(host);
      const stores = (await host.state.getRuntime()).stores;
      await stores.session.delete(conv);
      await host.settled();
      const taskId = (filed.output as { taskId: string }).taskId;
      // The board is still there, and the ending stands on it.
      expect(((await stores.resourceState.get("session", conv, `tasks/${taskId}`))?.state as Task | undefined)?.status).toBe("failed");
      expect(await reports(host, taken)).toEqual([{ taskId, session: conv, from: "conversation-board-undeliverable" }]);
    } finally {
      await host.dispose();
    }
  });

  it("gone, on attempt 2 of 2: is reported once, for the final failure only", async () => {
    const taken: Taken[] = [];
    const host = bootBoardHost({ plainFlows: { [ERROR_REPORTER_INTAKE_FLOW]: recordingIntake(taken) } });
    try {
      const conv = await host.conversation("alice", "desk");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "twice [slow:150] [fail]", assignee: "eng.tasker", maxAttempts: 2 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      // The first attempt fails and the second starts while the conversation is still there.
      await waitForRun(host, 2);
      expect(host.runs.map((run) => run.attempt)).toEqual([1, 2]);
      const stores = (await host.state.getRuntime()).stores;
      await stores.session.delete(conv);
      await host.settled();
      const taskId = (filed.output as { taskId: string }).taskId;
      const task = (await stores.resourceState.get("session", conv, `tasks/${taskId}`))?.state as Task | undefined;
      expect(task).toMatchObject({ status: "failed", attempts: 2 });
      expect(await reports(host, taken)).toEqual([{ taskId, session: conv, from: "conversation-board-undeliverable" }]);
    } finally {
      await host.dispose();
    }
  });

  it("aged: its notice still owed past the maximum debt age is reported once from the conversation's own pass", async () => {
    const taken: Taken[] = [];
    const host = bootBoardHost({ plainFlows: { [ERROR_REPORTER_INTAKE_FLOW]: recordingIntake(taken) } });
    try {
      const conv = await host.conversation("alice", "desk");
      const filing = await host.filingOf("alice", conv);
      // Every delivery of the ending is lost, so its notice stays owed.
      const lost = await host.loseDispatches("onTaskSettled");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "unheard [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      const { taskId } = filed.output as { taskId: string };
      await host.settled();
      lost.restore();
      const key = "noticeOwed:1:errored";
      const { partition: _partition, ...task } = (await host.row("alice", filing, taskId))!;
      expect(task.metadata?.[key]).toMatchObject({ ending: "errored" });
      expect(taken).toEqual([]);
      // Owed since long before the host's 24 h maximum age.
      await host.writeRow("alice", filing, { ...(task as Task), metadata: { ...task.metadata, [key]: { ...(task.metadata?.[key] as object), due: 1 } } });
      // The conversation's next touch runs its pass, which ends the notice.
      expect((await host.act("alice", conv, "listTasks_tasks", {})).error).toBeUndefined();
      await host.settled();
      const after = await host.row("alice", filing, taskId);
      expect(after?.metadata?.[key]).toBeNull();
      expect(after?.metadata?.["noticeUndeliverable:1:errored"]).toBeDefined();
      expect(await reports(host, taken)).toEqual([{ taskId, session: conv, from: "conversation-board-undeliverable" }]);
    } finally {
      await host.dispose();
    }
  });

  it("deleted: through the engine, is not reported, since the delete discarded its board and the task with it", async () => {
    const taken: Taken[] = [];
    const host = bootBoardHost({ plainFlows: { [ERROR_REPORTER_INTAKE_FLOW]: recordingIntake(taken) } });
    try {
      const conv = await host.conversation("alice", "desk");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "outlives it [slow:150] [fail]", assignee: "eng.tasker", maxAttempts: 1 });
      expect(filed.error, messageOf(filed.error)).toBeUndefined();
      await waitForRun(host);
      expect(host.runs).toHaveLength(1);
      expect((await deleteSession(host, "alice", conv)).status).toBe(204);
      await host.settled();
      // The task's run went on and failed for good...
      const run = (await host.requestsOf(host.runs[0]!.sessionId)).find((request) => request.actionName === "onTaskReceived");
      expect(run?.status).toBe("failed");
      // ...with its row gone, and no report made.
      const taskId = (filed.output as { taskId: string }).taskId;
      const stores = (await host.state.getRuntime()).stores;
      expect(await stores.resourceState.get("session", conv, `tasks/${taskId}`)).toBeUndefined();
      expect(taken).toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});

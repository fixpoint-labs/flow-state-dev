// FIX-2078; FIX-2083; FIX-2241; FIX-3145.
/**
 * How a session's board delivers each ending to the session that filed it:
 * the conversation ledger's `delivery`, which orchestration's one
 * delivery runs around every ending's write.
 *
 * - **The pass** a wake runs in the filer's session is the board's run entry
 *   (`dispatch`): one pass at a time, which pays every debt and clears the
 *   wake (`./board`).
 * - **The notice** arrives on `onTaskSettled`, a routed task's too.
 * - **Reaching the filer** from the running request: its own session; or,
 *   from a task session, the session that filed its task, on the flow the
 *   hand-over named at the task session's birth (`filingFlow`), both readonly
 *   server-written state. From anywhere else the wake delivers, its flow read from the filer's own session record
 *   by the engine.
 * - **A notice nobody can take** (the filer's session is gone while its board
 *   remains, or it aged out unheard) is said where its writer runs. A final
 *   failure's report is no part of the board: orchestration raises
 *   `orchestration.taskUndeliverable`, which the ledger carries, and
 *   Workforce's fill reports it (`../error-reporter/task-failure-fill`).
 *   Deleting a conversation deletes its board and the tasks on it, so a task
 *   that fails after the delete has no row to end and is not reported.
 * - **A midway question** is no ending and no notice: orchestration raises
 *   `orchestration.midwayQuestionAsked`, which the ledger carries, and
 *   Workforce's fill sends it to the filer as a message from the task's
 *   worker (`../messages/midway-question`).
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { DeclaredDelivery, Task, TaskNotice } from "@flow-state-dev/orchestration/tasks";
import { FILING_FLOW_STATE_KEY, FILING_SESSION_STATE_KEY } from "../workers/keys";
import { DISPATCH_ENTRY, TASK_SETTLED_ENTRY } from "./board-entries";
import { sessionIdOfFiling } from "./filing-session";
import { taskTitle } from "@flow-state-dev/orchestration/tasks";

/** The line said when the conversation that filed `task` can't be told how it ended. */
export function undeliverableLine(task: Task, notice: TaskNotice, detail: string): string {
  return `The conversation that filed task "${taskTitle(task)}" couldn't be told it ${notice.ending}: ${detail}`;
}

/** The conversation ledger's delivery. */
export function conversationDelivery(): DeclaredDelivery {
  return {
    passEntry: DISPATCH_ENTRY,
    noticeEntry: () => TASK_SETTLED_ENTRY,
    address: (ctx, filer) => {
      if (filer === ctx.session.identity.id) return { session: { id: filer } };
      const { state } = ctx.session;
      const filing = state[FILING_SESSION_STATE_KEY];
      const flow = state[FILING_FLOW_STATE_KEY];
      if (typeof filing === "string" && typeof flow === "string" && sessionIdOfFiling(filing) === filer) {
        return { session: { id: filer }, flowKind: flow };
      }
      return undefined;
    },
    onUndeliverable: async (ctx: BlockContext, row: Task, notice: TaskNotice, detail: string) => {
      // The task's ending stands; the conversation that filed it can't be told.
      ctx.emit.message(undeliverableLine(row, notice, detail));
    }
  };
}

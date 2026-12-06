// FIX-2078; FIX-1983; FIX-2083; BP-030.
/**
 * A task that failed for good is reported to the Error Reporter's intake,
 * riding its ending's delivery (epic decision (f)): the
 * filer's `onTaskSettled` sends it before it acknowledges the notice, so a
 * failed send leaves the notice owed and the report goes again with it. The
 * intake takes it as the task occurrence it already dedupes.
 *
 * A notice nobody can take (its conversation is gone) sends the report where
 * that refusal is handled. A routed task's report goes the same way.
 */
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { ERROR_REPORTER_INTAKE_FLOW, INTAKE_ENTRY, INTAKE_SESSION_ID } from "../error-reporter/keys";

/** What the intake did with a report. */
export type ReportOutcome = "taken" | "no-reporter" | "not-taken";

/**
 * Send one task failure to the Error Reporter's intake, as the task
 * occurrence it takes and dedupes. A Lab with no reporter refuses
 * `flow-not-found`: nobody will ever take it. Never throws.
 *
 * @param board The ledger's id and the session whose board the row is on.
 */
export async function sendTaskReport(
  ctx: BlockContext,
  row: Task,
  failure: { readonly attempt: number; readonly error: string },
  board: { readonly boardId: string; readonly session: string },
  from: string
): Promise<ReportOutcome> {
  const userId = ctx.session.identity.userId;
  if (userId === undefined) return "not-taken";
  try {
    const outcome = await dispatchThroughSeam(ctx, {
      type: "internal",
      action: INTAKE_ENTRY,
      flowKind: ERROR_REPORTER_INTAKE_FLOW,
      session: { key: INTAKE_SESSION_ID },
      payload: {
        occurrence: {
          kind: "task",
          at: row.completedAt ?? row.updatedAt ?? Date.now(),
          taskId: row.id,
          boardId: board.boardId,
          session: board.session,
          attempt: failure.attempt,
          error: failure.error,
          userId,
          ...(row.assignee !== undefined ? { assignee: row.assignee } : {}),
          ...(row.title !== undefined ? { title: row.title } : {}),
          ...(row.goal !== undefined ? { goal: row.goal } : {}),
          ...(row.run !== undefined ? { requestId: row.run.requestId, sessionId: row.run.sessionId } : {})
        }
      },
      from
    });
    if (outcome.ok) return "taken";
    return outcome.refused === "flow-not-found" ? "no-reporter" : "not-taken";
  } catch {
    return "not-taken";
  }
}

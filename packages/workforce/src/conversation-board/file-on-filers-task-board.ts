// FIX-2085 D1; FIX-3311.
/**
 * Filing a task from server code, as the user: on its filer's board, in the
 * user's own conversation with the filer, through the board's own filing (the
 * filer's flow's {@link FILE_SCHEDULED_TASK_ENTRY}, the block behind its
 * `createTask_tasks`). A schedule's fire files this way, and so does a
 * workgroup's open, starting its work with a task (`../messages/workgroup`).
 *
 * The filer is found on the running user's roster, and the conversation's
 * address is derived on the server from the run's identity, never the input.
 * What the board refuses (an assignee not among the filer's delegates, a
 * target that names no workgroup the assignee is in) fails the filing's
 * request, naming why; this answers once the filing is dispatched.
 */
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { FILE_SCHEDULED_TASK_ENTRY, FILE_WORKER_SCHEDULED_TASK_ENTRY } from "../schedules/keys";
import { criteriaState, deriveWorkerSessionId } from "../workers/derive-session-id";
import type { WorkerInstallation } from "../workers/installation";

/** What a filing from server code names: whose board it lands on, and the task as the board's filing takes it. */
export interface FilersBoardFiling {
  readonly filer: string;
  readonly goal: string;
  readonly assignee?: string;
  readonly title?: string;
  readonly target?: string;
  readonly priority?: number;
  readonly input?: Record<string, unknown>;
  readonly metadata?: Record<string, unknown>;
}

/**
 * File `filing` on its filer's board, in the user's conversation with the filer.
 *
 * @param lead How a refusal begins, such as "The scheduled task wasn't filed:".
 * @param byWorker Whether a worker asked for the filing (a routine it saved), so it is checked as that worker's own.
 * @returns The conversation it was filed in.
 * @throws Error naming why, before anything is dispatched: the assignee is the filer itself, the filer isn't on
 *   the roster or can't run, its flow keeps no board, or the run names no user; or the dispatch was refused.
 */
export async function fileOnFilersTaskBoard(
  ctx: BlockContext,
  installation: WorkerInstallation,
  filing: FilersBoardFiling,
  lead: string,
  byWorker = false
): Promise<{ sessionId: string }> {
  const { filer, ...task } = filing;
  // A task for the filer itself is a step only its own turn files (FIX-3302 D2).
  if (task.assignee === filer) {
    throw new Error(`${lead} its assignee is its filer, "${filer}". Name one of "${filer}"'s delegates.`);
  }
  const worker = await installation.rosterWorker(ctx, filer);
  if (worker === undefined) throw new Error(`${lead} no worker "${filer}" on your roster.`);
  if (worker.problem !== undefined) throw new Error(`${lead} worker "${filer}" can't run: ${worker.problem}.`);
  const entry = byWorker ? FILE_WORKER_SCHEDULED_TASK_ENTRY : FILE_SCHEDULED_TASK_ENTRY;
  const entries = (installation.workerFlows()[worker.flow]?.flow as { internal?: { actions?: Record<string, unknown> } } | undefined)?.internal?.actions;
  if (entries === undefined || !Object.hasOwn(entries, entry)) {
    throw new Error(`${lead} worker "${filer}" files no tasks (its flow "${worker.flow}" keeps no board).`);
  }
  // The user's own conversation with the filer: the address their own
  // message reaches, derived here from the run's identity, never the input.
  const identity = ctx.session.identity;
  if (identity.userId === undefined || identity.orgId === undefined) {
    throw new Error(`${lead} the run names no user in no organization.`);
  }
  const criteria = { worker: filer };
  const sessionId = await deriveWorkerSessionId({ userId: identity.userId, orgId: identity.orgId, flow: worker.flow, criteria });
  const outcome = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: entry,
    flowKind: worker.flow,
    session: { id: sessionId, state: criteriaState(criteria) },
    payload: task,
    from: "workforce-file-task"
  });
  if (!outcome.ok) throw new Error(`${lead} ${outcome.refused}: ${outcome.detail}`);
  return { sessionId: outcome.sessionId };
}

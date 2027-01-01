// FIX-2160.
/**
 * Where a message addressed to a task or a session lands, checked
 * before anything is written.
 *
 * `{ task: id }` lands in the session that works the task: a read across the
 * user's sessions finds the board that holds the row, by the row's key, and
 * the row's run link names the session. `{ session: id }` lands in that conversation of the user's. Both are
 * then checked the same way, on the session's own record as the engine reads
 * it for this user (`requestHost.sessions.read`): the user, their organization
 * and tenant, the worker it runs and that worker's flow now. A task's session
 * skips the markers check (it is a task session by design) and adds one of its
 * own: a worker that hears only in its tasks' sessions (the coder) is refused
 * while a task there is open, since its only answer would resume the coding
 * session the work is in.
 *
 * {@link checkTargetSession} is the check on its own, for a send that already
 * knows the session: a resend reruns it on the session its row names.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { PeerSessionView } from "@flow-state-dev/core/internal";
import {
  isTerminalStatus,
  type TaskCollectionRef
} from "@flow-state-dev/orchestration/tasks";
import { tasksInSession } from "@flow-state-dev/orchestration/internal";
import { CONVERSATION_LEDGER_ID, conversationLedgerAt, sessionsHoldingTask } from "../conversation-board/ledger";
import type { RosterWorker, WorkerInstallation } from "../workers/installation";
import { FILING_SESSION_STATE_KEY, TASK_ID_STATE_KEY, WORKER_ID_STATE_KEY } from "../workers/keys";
import { messageHearingOf } from "./received-mark";
import { messageBoardOfState } from "./message-board";
import { boardSessionFromBirthState } from "../conversation-board/birth-state-board";
import { turnFromOutside } from "./outside-text";
import { requestHostOf } from "@flow-state-dev/core/internal";

/** A message's target: a worker by its id, a task by its id, or one of the user's conversations by its session id. */
export type MessageTarget = string | { readonly task: string } | { readonly session: string };

/** A target the check let through: the session it lands in, and the worker that runs it. */
export interface CheckedTarget {
  readonly sessionId: string;
  readonly worker: RosterWorker;
  /** The message board the session is on, read off its own record: a message there goes on that board. */
  readonly board?: string;
}

/** What a check came to: the target, or a refusal for the model. */
export type TargetCheck = { readonly ok: true; readonly target: CheckedTarget } | { readonly ok: false; readonly error: string };

const refuse = (error: string): TargetCheck => ({ ok: false, error });

/**
 * Check a session a message would land in, before anything is written.
 *
 * @param of What the session was reached by: a `{ session }` as typed, or a
 *   task's session, with the ledger the task is on (its rows decide whether
 *   a coding task there still runs).
 */
export async function checkTargetSession(
  ctx: BlockContext,
  installation: WorkerInstallation,
  sessionId: string,
  of: { readonly session: true } | { readonly task: string; readonly ledger: TaskCollectionRef }
): Promise<TargetCheck> {
  const viaTask = "task" in of;
  const notFound = viaTask
    ? `no_task_session: no task "${of.task}" of yours has a session to message. A task that hasn't started has none.`
    : `no_session: no conversation "${sessionId}" of yours.`;
  const sessions = requestHostOf(ctx)?.sessions;
  if (sessions === undefined) return refuse(`${notFound} (This host can't check a session, so only a worker's name reaches one.)`);
  const view: PeerSessionView | undefined = await sessions.read(sessionId);
  if (view === undefined) return refuse(notFound);

  const state = view.state;
  if (!viaTask && (state[TASK_ID_STATE_KEY] != null || state[FILING_SESSION_STATE_KEY] != null)) {
    return refuse(
      `not_a_conversation: "${sessionId}" is a session working a task, not a conversation. Message the task with to: { task: id }.`
    );
  }
  const workerId = state[WORKER_ID_STATE_KEY];
  const worker = typeof workerId === "string" ? await installation.rosterWorker(ctx, workerId) : undefined;
  if (worker === undefined) return refuse(`no_worker: the worker in "${sessionId}" isn't on your roster now.`);
  if (worker.problem !== undefined) return refuse(`worker_unavailable: worker "${worker.id}" can't be messaged: ${worker.problem}.`);
  if ((view.flowId ?? view.flowKind) !== worker.flow) {
    return refuse(`worker_unavailable: worker "${worker.id}" has moved to another flow since "${sessionId}" was opened.`);
  }

  if (messageHearingOf(installation.workerFlows()[worker.flow]?.flow) === "task-sessions") {
    if (!viaTask) {
      return refuse(
        `not_a_conversation: "${worker.id}" has no conversations; it answers only from its tasks' sessions. Message one of its tasks with to: { task: id }.`
      );
    }
    // The task and its follow-ups, which run in that session one at a time.
    if ((await tasksInSession(of.ledger, sessionId)).some((row) => !isTerminalStatus(row.status))) {
      return refuse(
        `task_running: task "${of.task}" is still running, and a message would reach the work itself. ` +
          `Read it with getTask, or message it once it has ended.`
      );
    }
  }
  if (sessionId === ctx.session.identity.id) return refuse("not_yourself: that is the session you're writing from.");
  const board = messageBoardOfState(state);
  return { ok: true, target: { sessionId, worker, ...(board === undefined ? {} : { board }) } };
}

/**
 * Resolve `{ task: id }` to the session its run named, then check it.
 * No row, no run link (not started), an id held in more than
 * one of the user's conversations, and another user's: one refusal,
 * `no_task_session`, so it says nothing of another user's tasks.
 */
export async function checkTaskTarget(
  ctx: BlockContext,
  installation: WorkerInstallation,
  taskId: string
): Promise<TargetCheck> {
  const found = await taskSessionOf(ctx, taskId);
  if (found === undefined) {
    return refuse(`no_task_session: no task "${taskId}" of yours has a session to message. A task that hasn't started has none.`);
  }
  return checkTargetSession(ctx, installation, found.sessionId, { task: taskId, ledger: found.ledger });
}

// FIX-2686.
/**
 * The sessions whose board may hold a task the turn named. In a turn a
 * delivery from outside started, only the two the server recorded: the
 * running session, and the one whose task it works. The id may be the
 * outsider's, and a search would hand it the user's other conversations.
 */
async function sessionsToSearch(ctx: BlockContext, taskId: string): Promise<string[]> {
  if (!turnFromOutside(ctx)) {
    try {
      return await sessionsHoldingTask(ctx, CONVERSATION_LEDGER_ID, taskId);
    } catch (error) {
      if ((error as Error).name !== "UntrustedReachError") throw error;
    }
  }
  const above = boardSessionFromBirthState(ctx);
  return [...new Set([ctx.session.identity.id, ...(above === undefined ? [] : [above])])];
}

/**
 * The session the task `taskId` runs in, as its run named it, with the ledger
 * that holds the row: `undefined` for no row, no run link (not started, or a
 * plan step), and an id held in more than one of the user's conversations.
 * The lookup only: what may be done there is the caller's check.
 */
export async function taskSessionOf(
  ctx: BlockContext,
  taskId: string
): Promise<{ readonly sessionId: string; readonly ledger: TaskCollectionRef } | undefined> {
  // Only boards that, as this request reads them, hold the row count.
  const held: TaskCollectionRef[] = [];
  for (const session of await sessionsToSearch(ctx, taskId)) {
    const ledger = await conversationLedgerAt(ctx, session);
    // A durable board reads a finished task by id.
    await ledger?.load?.([taskId]);
    if (ledger?.get(taskId) !== undefined) held.push(ledger);
  }
  if (held.length !== 1) return undefined;
  const ledger = held[0]!;
  const sessionId = ledger.get(taskId)?.run?.sessionId;
  return sessionId == null ? undefined : { sessionId, ledger };
}

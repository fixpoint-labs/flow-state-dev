// FIX-2239, epic ER-4 and D3; FIX-2058 ER-2; FIX-2578.
/**
 * A message queues behind the user: one to a
 * session stopped for the user, or to a task held on one, lands only once
 * nothing holds it. Checked at `onMessageReceived`'s admission, after the take
 * and before the items, the one point every send, call and resend passes.
 *
 * What holds a session:
 *
 * - **a request of the session parked for the user** (`RequestHost.waits.userStop`).
 *   The message parks on the wait gate bound to that request, and the engine
 *   resumes it when that request ends: it waits for the stopped request to
 *   end, not merely resume, since the session is busy until then.
 * - **in a task's session, an open hold on its task** (`hasOpenHold`): a stop for the user and a question both hold. A question has no
 *   request to wait on, so the message parks bound to the task, with a
 *   short deadline, and looks again.
 *
 * Every resume looks again. While it waits, the row says so
 * (`queuedBehind: "user"`), which a call's `running` answer reads. A parked
 * message is a wait, never the user's stop: nothing the user answers counts it.
 * A message whose park would pass `MAX_WAIT_DEPTH` isn't admitted: its request
 * ends without landing it, and the sending session's pass sends it again.
 *
 * One hold never queues a message: a task's wait on something outside the
 * board (an `external` hold, such as a coding task's wait on its
 * pull request). The system holds it, not the user, and a message is news it
 * waits for, so {@link answerExternalWait} answers it with the message's words
 * before the queue is reached.
 */
import { requestHostOf, canHoldWait, MAX_WAIT_DEPTH, parkOnWait } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WaitGateBinding } from "@flow-state-dev/core/internal";
import { findTaskPartitions, hasOpenHold, releaseUserStop, tasksInSession } from "@flow-state-dev/orchestration/internal";
import { externalHoldOf } from "@flow-state-dev/orchestration/tasks";
import { CONVERSATION_LEDGER_ID, conversationLedgerAt } from "../conversation-board/ledger";
import { TASK_ID_STATE_KEY } from "../workers/keys";
import { messageLogOf, type WorkerMessageResourceState } from "./message-log";

/** How often a message queued behind a task's question looks again, at most. */
export const QUESTION_RECHECK_MS = 30_000;

/** What holds the running session for the user now, as a wait binds to it; `null` when nothing does. */
async function userHoldOf(ctx: BlockContext): Promise<WaitGateBinding | null> {
  const stop = await requestHostOf(ctx)?.waits?.userStop?.();
  if (stop !== undefined) return { requestId: stop.requestId };
  const taskId = ctx.session.state?.[TASK_ID_STATE_KEY];
  if (typeof taskId !== "string" || taskId.length === 0) return null;
  const sessionId = ctx.session.identity.id;
  for (const partition of await findTaskPartitions(ctx, CONVERSATION_LEDGER_ID, taskId)) {
    const ledger = await conversationLedgerAt(ctx, partition);
    if (ledger === undefined) continue;
    const held = tasksInSession(ledger, sessionId).find(hasOpenHold);
    if (held !== undefined) return { board: ledger.collectionId, taskId: held.id };
  }
  return null;
}

// FIX-2578.
/**
 * Answer the open `external` hold of the running task session's task with
 * message `row`: its words, as `"service"`, by its sender's
 * handle, so the run reads them quoted as the sender's, never as the user's.
 * The answer owes the task one more turn on the same attempt, which reads
 * them. Keyed by the message, so a copy sent again answers once.
 *
 * A message whose steer is on the task already (an earlier take answered the
 * wait, then died before it marked the message delivered) counts as taken
 * whether or not a wait is open now: the retry finishes its delivery, and
 * never runs it as an ordinary turn, nor answers a wait opened since.
 *
 * @returns `true` once the hold took it, now or on an earlier take; `false`
 *   when the session runs no task, the task holds no open external wait, or
 *   the write was declined (an answer landed first), and the message goes on
 *   as any other.
 */
export async function answerExternalWait(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "from" | "text">): Promise<boolean> {
  const taskId = ctx.session.state?.[TASK_ID_STATE_KEY];
  if (typeof taskId !== "string" || taskId.length === 0) return false;
  const sessionId = ctx.session.identity.id;
  const key = `message:${row.id}`;
  for (const partition of await findTaskPartitions(ctx, CONVERSATION_LEDGER_ID, taskId)) {
    const ledger = await conversationLedgerAt(ctx, partition);
    if (ledger?.answer === undefined) continue;
    for (const task of tasksInSession(ledger, sessionId)) {
      if ((task.steers ?? []).some((steer) => steer.id === key)) return true;
      const hold = externalHoldOf(task);
      if (hold === undefined) continue;
      const outcome = await ledger.answer(task.id, { questionId: hold.id, message: row.text, from: "service", by: row.from, key });
      return outcome.outcome === "recorded";
    }
  }
  return false;
}

// FIX-3008.
/**
 * End the stop the running task session's task is parked on for the user
 * when `message` is the close that stop names (`message.closes`, a followed
 * pull request's merge or close; the stop's `source.closedBy`, a review of
 * work on that pull request). The task goes on: its run reads the stop ended
 * and reads the pull request. A close of anything else, or a message that
 * closes nothing, leaves every stop alone.
 *
 * @returns `true` once the stop ended, now or by an earlier copy of the close;
 *   `false` when nothing waits for it, and the message goes on as any other.
 */
export async function releaseStopOnClose(ctx: BlockContext, message: Pick<WorkerMessageResourceState, "closes">): Promise<boolean> {
  const closes = message.closes;
  if (closes === undefined) return false;
  const taskId = ctx.session.state?.[TASK_ID_STATE_KEY];
  if (typeof taskId !== "string" || taskId.length === 0) return false;
  const sessionId = ctx.session.identity.id;
  for (const partition of await findTaskPartitions(ctx, CONVERSATION_LEDGER_ID, taskId)) {
    const ledger = await conversationLedgerAt(ctx, partition);
    if (ledger === undefined) continue;
    for (const task of tasksInSession(ledger, sessionId)) {
      if ((await releaseUserStop(ctx, task, closes)) === "released") return true;
    }
  }
  return false;
}

/**
 * Wait while the user holds the running session, before message `row` lands.
 *
 * @returns `"admitted"` once nothing holds it; `"not_admitted"` when its wait
 *   would be too deep, or the request was stopped while it waited.
 */
export async function queueBehindUser(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id">): Promise<"admitted" | "not_admitted"> {
  const waits = requestHostOf(ctx)?.waits;
  // A host that can't hold a wait can't queue a message: it lands as before. That includes a host
  // with no sweeper, since a question's park looks again only when its deadline resumes it.
  if (waits === undefined || !canHoldWait(ctx) || ctx.runOnce === undefined || ctx.suspend === undefined) return "admitted";
  const once = ctx.runOnce.bind(ctx);
  const ref = await messageLogOf(ctx).getOptional(row.id);
  for (let round = 0; ; round += 1) {
    // Read once per round and recorded: the replay after a park decides as the first run did.
    const hold = await once(`fsd.queue.hold:${row.id}:${round}`, () => userHoldOf(ctx));
    if (hold === null) {
      if (round > 0) await ref?.updateState(({ queuedBehind: _queued, ...rest }) => rest);
      return "admitted";
    }
    const depth = await once(`fsd.queue.depth:${row.id}:${round}`, () => waits.depth({ binding: hold }));
    if (depth > MAX_WAIT_DEPTH) return "not_admitted";
    if (round === 0) await ref?.patchState({ queuedBehind: "user" });
    const planned = await once(`fsd.queue.plan:${row.id}:${round}`, async () => ({
      gateId: `queue:${row.id}#${globalThis.crypto.randomUUID()}`,
      deadline:
        Date.now() +
        ("requestId" in hold
          ? waits.deadlines.defaultMs
          : Math.min(waits.deadlines.maxMs, Math.max(waits.deadlines.minMs, QUESTION_RECHECK_MS)))
    }));
    const outcome = await parkOnWait(ctx, {
      gateId: planned.gateId,
      binding: hold,
      deadline: planned.deadline,
      message: `Message ${row.id} waits for the user to answer`
    });
    if ("stopped" in outcome) return "not_admitted";
  }
}

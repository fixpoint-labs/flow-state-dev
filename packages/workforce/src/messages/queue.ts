// FIX-2239, epic ER-4 and D3; FIX-2058 ER-2; FIX-2578; FIX-3579.
/**
 * A message queues behind the user: one to a
 * session stopped for the user, or to a task held on one, lands once
 * nothing holds it, or {@link QUEUE_LIMIT_MS} after it was sent. The limit is
 * so an unanswered question, or a stop whose turn never ends, can't keep a
 * message unread for good: the message then lands beside the stop, which stays
 * open to answer. Checked at `onMessageReceived`'s admission, after the take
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
import { hasOpenHold, hasSteer, releaseUserStop, tasksInSession } from "@flow-state-dev/orchestration/internal";
import { externalHoldOf, type Task, type TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { sessionTaskOf } from "../conversation-board/birth-state-board";
import { ledgerFromBirthState } from "../conversation-board/ledger";
import { sessionOpenTask } from "../conversation-board/steer";
import { startOwedEventTurn } from "../conversation-board/steer-turn-start";
import { messageLogOf, type WorkerMessageResourceState } from "./message-log";
import { markTask } from "./outside-text";

/** How often a message queued behind a task's question looks again, at most. */
export const QUESTION_RECHECK_MS = 30_000;

/** How long after it was sent a message may still queue behind the user: past it, it lands while the stop stays open. */
export const QUEUE_LIMIT_MS = 5 * 60_000;

/** What holds the running session for the user now, as a wait binds to it; `null` when nothing does. */
async function userHoldOf(ctx: BlockContext): Promise<WaitGateBinding | null> {
  const stop = await requestHostOf(ctx)?.waits?.userStop?.();
  if (stop !== undefined) return { requestId: stop.requestId };
  if (sessionTaskOf(ctx) === undefined) return null;
  const ledger = await ledgerFromBirthState(ctx);
  const held = ledger === undefined ? undefined : (await tasksInSession(ledger, ctx.session.identity.id)).find(hasOpenHold);
  return held === undefined ? null : { board: ledger!.collectionId, taskId: held.id };
}

/** The key a message's words are kept on a task under, so a copy sent again adds nothing. */
const steerKeyOf = (messageId: string): string => `message:${messageId}`;

// FIX-3352.
/**
 * Start the turn a write here left task `id` owed, once the events beside it are in. The board's own
 * writes start it; this session holds the ledger bare, and no pass of the filing
 * session's board need come: with nothing started, the task stays queued.
 */
async function startIfOwed(ctx: BlockContext, ledger: TaskCollectionRef, id: string): Promise<void> {
  const task = ledger.get(id);
  if (task?.turnOwed === true) await startOwedEventTurn(ctx, task);
}

// FIX-2578.
/**
 * Answer the open `external` hold of the running task session's task with
 * message `row`: its words, as `"service"`, by its sender's
 * handle, so the run reads them quoted as the sender's, never as the user's.
 * The answer owes the task one more turn on the same attempt, which reads
 * them, and starts it. Keyed by the message, so a copy sent again answers once.
 *
 * A message whose steer is on the task already (an earlier take answered the
 * wait, then died before it marked the message delivered) counts as taken
 * whether or not a wait is open now: the retry finishes its delivery and starts
 * the turn if it is still owed. It never runs as an ordinary turn, nor answers a
 * wait opened since.
 *
 * @param marks The words are outside text: mark the task first, so the turn that reads them is limited.
 * @returns `true` once the hold took it, now or on an earlier take; `false`
 *   when the session runs no task, the task holds no open external wait, or
 *   the write was declined (an answer landed first), and the message goes on
 *   as any other.
 */
export async function answerExternalWait(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "from" | "text">, marks = false): Promise<boolean> {
  if (sessionTaskOf(ctx) === undefined) return false;
  const key = steerKeyOf(row.id);
  const ledger = await ledgerFromBirthState(ctx);
  if (ledger?.answer === undefined) return false;
  for (const task of await tasksInSession(ledger, ctx.session.identity.id)) {
    if (hasSteer(task.steers, key)) {
      await startIfOwed(ctx, ledger, task.id);
      return true;
    }
    const hold = externalHoldOf(task);
    if (hold === undefined) continue;
    if (marks) await markTask(ledger, task);
    const outcome = await ledger.answer(task.id, { questionId: hold.id, message: row.text, from: "service", by: row.from, key });
    if (outcome.outcome === "recorded") await startIfOwed(ctx, ledger, task.id);
    return outcome.outcome === "recorded";
  }
  return false;
}

// FIX-2994.
/**
 * Steer the running task session's open task with `message`, for a flow
 * whose coding session hears nothing else while its task is open
 * (`steersOpenTask`): its words, as `"service"`, by its sender's handle, keyed
 * by the message. The task's next turn reads them: the one an earlier message
 * of the same delivery woke, or its next attempt.
 *
 * @param marks As {@link answerExternalWait}'s.
 * @returns `"steered"` once the words are on the task; `"none"` when the
 *   session has no open task, and the message goes on as any other; `"refused"`
 *   when the task takes no more steers, so the message isn't delivered.
 */
export async function steerOpenTask(ctx: BlockContext, message: Pick<WorkerMessageResourceState, "id" | "from" | "text">, marks = false): Promise<"steered" | "none" | "refused"> {
  const open = await sessionOpenTask(ctx);
  if (open?.ledger.steer === undefined) return "none";
  if (marks) await markTask(open.ledger, open.row);
  const outcome = await open.ledger.steer(open.row.id, { message: message.text, from: "service", by: message.from, key: steerKeyOf(message.id), joins: true });
  if (outcome.outcome !== "declined") {
    // Woken by this write; a turn owed before it was started by the write that owed it.
    if (open.row.turnOwed !== true) await startIfOwed(ctx, open.ledger, open.row.id);
    return "steered";
  }
  return outcome.reason === "steer-limit" ? "refused" : "none";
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
  if (sessionTaskOf(ctx) === undefined) return false;
  const ledger = await ledgerFromBirthState(ctx);
  if (ledger === undefined) return false;
  for (const task of await tasksInSession(ledger, ctx.session.identity.id)) {
    if ((await releaseUserStop(ctx, task, closes)) === "released") return true;
  }
  return false;
}

// FIX-2990.
/**
 * Whether `message` is a close (`message.closes`) sent to a task session whose
 * latest task (a follow-up chain's newest) failed or was cancelled. Such a task's pull-request follow hears only its close, so
 * the session's record learns what became of the pull request; the close
 * lands as its item and runs no turn, which would wake a task that ended. A
 * completed task's follow isn't narrowed, and its close runs a turn as before.
 */
export async function closesEndedTask(ctx: BlockContext, message: Pick<WorkerMessageResourceState, "closes">): Promise<boolean> {
  if (message.closes === undefined) return false;
  if (sessionTaskOf(ctx) === undefined) return false;
  const ledger = await ledgerFromBirthState(ctx);
  if (ledger === undefined) return false;
  // A chain's earlier tasks don't count: a completed root under a failed follow-up still wakes nothing.
  const latest = (await tasksInSession(ledger, ctx.session.identity.id)).reduce<Task | undefined>((newest, task) => (newest === undefined || task.createdAt > newest.createdAt ? task : newest), undefined);
  return latest?.status === "failed" || latest?.status === "cancelled";
}

/**
 * Wait while the user holds the running session, before message `row` lands.
 *
 * @returns `"admitted"` once nothing holds it, or it has waited {@link QUEUE_LIMIT_MS}; `"not_admitted"` when its wait
 *   would be too deep, or the request was stopped while it waited.
 */
export async function queueBehindUser(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "at">): Promise<"admitted" | "not_admitted"> {
  const waits = requestHostOf(ctx)?.waits;
  // A host that can't hold a wait can't queue a message: it lands as before. That includes a host
  // with no sweeper, since a question's park looks again only when its deadline resumes it.
  if (waits === undefined || !canHoldWait(ctx) || ctx.runOnce === undefined || ctx.suspend === undefined) return "admitted";
  const once = ctx.runOnce.bind(ctx);
  const ref = await messageLogOf(ctx).getOptional(row.id);
  // From when it was sent, not from this take: a message taken again keeps the wait it has spent.
  const until = row.at + QUEUE_LIMIT_MS;
  for (let round = 0; ; round += 1) {
    // Read once per round and recorded: the replay after a park decides as the first run did.
    const hold = await once(`fsd.queue.hold:${row.id}:${round}`, async () => (Date.now() >= until ? null : await userHoldOf(ctx)));
    if (hold === null) {
      if (ref?.state.queuedBehind !== undefined) await ref?.updateState(({ queuedBehind: _queued, ...rest }) => rest);
      return "admitted";
    }
    const depth = await once(`fsd.queue.depth:${row.id}:${round}`, () => waits.depth({ binding: hold }));
    if (depth > MAX_WAIT_DEPTH) return "not_admitted";
    if (round === 0) await ref?.patchState({ queuedBehind: "user" });
    const planned = await once(`fsd.queue.plan:${row.id}:${round}`, async () => ({
      gateId: `queue:${row.id}#${globalThis.crypto.randomUUID()}`,
      // A task's hold has no request whose end resumes this, so it looks again sooner.
      deadline:
        Date.now() +
        Math.min(
          waits.deadlines.maxMs,
          Math.max(waits.deadlines.minMs, Math.min(until - Date.now(), "requestId" in hold ? waits.deadlines.defaultMs : QUESTION_RECHECK_MS))
        )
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

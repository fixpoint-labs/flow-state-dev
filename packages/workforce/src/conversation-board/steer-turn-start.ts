// FIX-2086 D2.
/**
 * Starting the turn a steer is owed, in the session its task's
 * run link names.
 *
 * A leaf, so the board (`./board`), which starts the turn after a steer that
 * leaves its task waiting on it, reads it without importing the session's
 * door (`./steer`), which reads the board.
 */
import { type BlockContext } from "@flow-state-dev/core/types";
import { requestHostOf, dispatchThroughSeam } from "@flow-state-dev/core/internal";
import { STEER_TURN_DUE_MS } from "@flow-state-dev/orchestration/internal";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { STEER_TURN_ENTRY } from "./board-entries";
import { taskFromOutside } from "../messages/outside-text";

/**
 * What a steer's sender is told when the steer was kept but no turn could
 * start for it: the task has no run in a session to wake, so nothing acts on
 * the message until the task runs again.
 */
export const STEER_TURN_NOT_STARTED =
  "The message was recorded on the task, but no turn could be started for it: the task has no run in a session to wake. " +
  "Nothing acts on it until the task runs again; don't say it is being worked on.";

/**
 * Start the turn owed to `row`'s untaken steer (D2), in the session its run
 * link names: the wake first, so a lost start is still paid, then the entry at
 * once. A row with no run in a session yet has no turn to start: its next
 * attempt's brief carries the steer.
 *
 * @param flowKind The flow that session runs on, when it isn't the running one.
 * @returns Whether the turn was started or owed: `false` when the task names no
 *   session, or neither the wake nor the start could be written (a start the
 *   runtime refused counts as not written).
 */
export async function startOwedSteerTurn(ctx: BlockContext, row: Task, flowKind?: string): Promise<boolean> {
  const sessionId = row.run?.sessionId;
  if (sessionId === undefined) return false;
  const wakes = requestHostOf(ctx)?.wakes;
  let owed = false;
  try {
    if (wakes !== undefined) {
      await wakes.owe({ entry: STEER_TURN_ENTRY, dueAt: Date.now() + STEER_TURN_DUE_MS, sessionId });
      owed = true;
    }
  } catch (error) {
    console.warn(`[workforce] the wake for task "${row.id}"'s steer turn couldn't be written; its start runs now only`, {
      error: (error as Error).message
    });
  }
  try {
    const outcome = await dispatchThroughSeam(ctx, {
      type: "internal",
      action: STEER_TURN_ENTRY,
      ...(flowKind !== undefined ? { flowKind } : {}),
      session: { id: sessionId },
      payload: {},
      from: "workforce-steer-turn",
      outside: taskFromOutside(row)
    });
    // A refusal starts nothing, as a throw doesn't: only the wake, if one was owed.
    return outcome.ok || owed;
  } catch {
    // Not definitive: the wake starts it.
    return owed;
  }
}

/**
 * How long the turn an event woke waits for the events sent with it. GitHub sends a review,
 * then each of its comments, about a second apart: a turn started on the first would act on
 * the review without them, and need another turn for the rest.
 */
const EVENTS_GATHER_MS = 5_000;

// FIX-3352.
/**
 * {@link startOwedSteerTurn} for a turn an outside event woke: the wake alone, due once the
 * events sent with it are in, so one turn reads them all. On a host that keeps no wakes, or
 * when the wake isn't written, the turn starts at once.
 */
export async function startOwedEventTurn(ctx: BlockContext, task: Task, flowKind?: string): Promise<boolean> {
  const sessionId = task.run?.sessionId;
  if (sessionId === undefined) return false;
  try {
    if (await requestHostOf(ctx)?.wakes?.owe({ entry: STEER_TURN_ENTRY, dueAt: Date.now() + EVENTS_GATHER_MS, sessionId })) return true;
  } catch {
    // Not written: start it now, which says so if its own wake fails too.
  }
  return startOwedSteerTurn(ctx, task, flowKind);
}

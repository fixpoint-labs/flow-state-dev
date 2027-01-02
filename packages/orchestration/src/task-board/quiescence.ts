/**
 * The one definition of a task board's exit question, read by the worker's
 * idle-wait predicate (`predicates.ts`) and the exit check
 * (`blocks/check-board.ts`), so the two can't drift apart.
 *
 * The wake test also checks `hasClaimableTask`: a board can hold newly claimable
 * work while this reads `continue`, and a sleeping worker must still stir.
 */
import type { TaskCollectionRef } from "../tasks";
import {
  activeWorkerCount,
  hasClaimableTask,
  inFlightCount,
  type RunsElsewhere,
} from "./shared";

/**
 * - `drained`: nothing is left for this drain to wait on. Dominates the others.
 * - `blocked`: nothing is claimable and no worker is active (every running row
 *   waits on a person), so continuing would spin. `complete-or-blocked` only.
 * - `exit`: `onIdle: "wait"` and the caller's `shouldExit` said to stop.
 * - `continue`: there is still something to wait on.
 */
export type BoardQuiescence = "drained" | "blocked" | "exit" | "continue";

export interface BoardQuiescenceOptions {
  onIdle: "wait" | "complete" | "complete-or-blocked";
  /** `onIdle: "wait"` only: the caller's own termination test. */
  shouldExit?: (collection: TaskCollectionRef) => boolean;
  /**
   * Rows whose work is routed to a child session, which this drain doesn't wait
   * on while the row's lease holds (see `countWaitable` in `shared.ts`). A lapsed
   * one holds the drain open until it is reclaimed. Pass the same function to both
   * callers.
   */
  runsElsewhere?: RunsElsewhere;
}

/**
 * Classify the board's current state. Synchronous and read-only, cheap enough to run on
 * every idle-wait event.
 */
export function boardQuiescence(
  collection: TaskCollectionRef,
  options: BoardQuiescenceOptions
): BoardQuiescence {
  if (options.onIdle === "wait") {
    return options.shouldExit?.(collection) === true ? "exit" : "continue";
  }
  if (inFlightCount(collection, options.runsElsewhere) === 0) return "drained";
  if (options.onIdle === "complete") return "continue";
  if (activeWorkerCount(collection, options.runsElsewhere) === 0 && !hasClaimableTask(collection)) {
    return "blocked";
  }
  return "continue";
}

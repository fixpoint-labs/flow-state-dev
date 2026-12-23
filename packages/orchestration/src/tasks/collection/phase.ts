/**
 * A task's phase: where it stands on a long board, the one answer to "does a
 * request on this board read it?".
 *
 * - `open`: queued, running or waiting. Dispatch reads it.
 * - `finished`: done, failed or cancelled. History reads it, a page at a time.
 * - `owed`: finished, and still owing its filer something a pass pays (a
 *   notice, a resume, a cancel, a cascade, a lapsed wait slot). A request reads
 *   it as it reads open work, until the debt is paid.
 *
 * Every durable ledger declares an index on it (`TASK_PHASE_INDEX`), so a
 * request reads the rows in play, `open` and `owed`, and never the whole
 * board.
 */
import type { Task } from "../schema/task";
import { isTerminalStatus } from "../schema/task-status";
import { owesAnyNotice } from "../notice/task-notice";

/** A task's phase, as the ledger's phase index keeps it. */
export type TaskPhase = "open" | "owed" | "finished";

/** The phases a request reads: the rows in play. */
export const PHASES_IN_PLAY: readonly TaskPhase[] = ["open", "owed"];

/**
 * Whether a finished task still owes its filer something a pass pays.
 *
 * Invariant: the phase index is what a request reads its debts from, so every
 * field a pass pays from must be named here. A new kind of debt written on a
 * finished task and left out of this check is never read, so never paid.
 */
function owesItsFiler(task: Task): boolean {
  return (
    owesAnyNotice(task) ||
    task.resumeOwed === true ||
    task.cancelOwed === true ||
    task.cascadeOwed != null ||
    task.wait?.lapsed === true
  );
}

/** The phases `task` is found under: `open`; or `finished`, plus `owed` while it owes. */
export function taskPhases(task: Task): TaskPhase[] {
  if (!isTerminalStatus(task.status)) return ["open"];
  return owesItsFiler(task) ? ["finished", "owed"] : ["finished"];
}

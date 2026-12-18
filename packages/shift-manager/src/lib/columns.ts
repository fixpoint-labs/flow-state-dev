// FIX-1651; BR-12; FIX-2131.
/**
 * Where a board row sits in the design's five columns.
 *
 * The task substrate has six statuses and the design draws five columns, so
 * several statuses share one. The row keeps its own status word on its card;
 * the column only groups. IN REVIEW is drawn and stays empty: no shipped
 * status means "in review" yet, and what does is not decided yet. A task
 * that waits is RUNNING: what it waits on shows through its open holds and its
 * Inbox item, not a column of its own. A task held for its filer's release
 * waits in QUEUED, tagged *held*. An unknown word is QUEUED with
 * the word on the card, never hidden.
 */

import type { TaskHold } from "@flow-state-dev/orchestration/tasks";

/** The five columns, in the order the board draws them: design v2's (v2:1327). */
export const COLUMNS = ["QUEUED", "RUNNING", "IN REVIEW", "NEEDS YOU", "DONE"] as const;

/** One of the five. */
export type Column = (typeof COLUMNS)[number];

/** Which column a stored status belongs in; `holds` tells a task held for release, which waits in QUEUED. */
export function columnFor(stored: string, holds?: readonly TaskHold[] | null): Column {
  switch (stored) {
    case "running":
      return "RUNNING";
    case "waiting":
      return isHeld({ status: stored, holds }) ? "QUEUED" : "RUNNING";
    case "failed":
      return "NEEDS YOU";
    case "done":
    case "cancelled":
      return "DONE";
    default:
      return "QUEUED";
  }
}

/** Whether the row carries the *held* tag in QUEUED: filed, and not to start until its filer releases it. */
export function isHeld(task: { status: string; holds?: readonly TaskHold[] | null }): boolean {
  return task.status === "waiting" && (task.holds ?? []).some((hold) => hold.source.kind === "board" && hold.ask.kind === "release");
}

// BR-15.
/** Whether a row is done: Tasks leaves these out. */
export function isDone(stored: string): boolean {
  return columnFor(stored) === "DONE";
}

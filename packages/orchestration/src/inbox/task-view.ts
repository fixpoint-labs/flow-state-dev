/**
 * The task view: what a person sees of one task. Its status is the stored
 * one, in the words apps show; *waiting on you* is read from its holds
 * (`hold`), never a second status word.
 *
 * It reads holds the way the Inbox does (`openUserHolds`), and spend the way
 * a board's reader does (`taskSpendView`); it builds no Inbox item and no
 * second hold read. Browser-safe, like the rest of this entry.
 */
import { taskSpendView, type TaskSpendView } from "../tasks/spend";
import { taskSpendViewSchema } from "../tasks/schema/spend";
import { isTerminalStatus, taskStatusSchema, type TaskStatus } from "../tasks/schema/task-status";
import type { Task } from "../tasks/schema/task";
import { openUserHolds } from "./holds";
import type { InboxHold, InboxTaskInput } from "./types";
import { taskTitle } from "../tasks/derived-title";

/** A task as the view reads it: an Inbox row plus what a board publishes beside it. A `Task` on its board fits. */
export type TaskViewInput = InboxTaskInput & {
  readonly error?: string | null;
  readonly statusNote?: string | null;
  /** The stored ledger (a raw board row) or the view `listTasks` already folded it to. */
  readonly spend?: Task["spend"] | TaskSpendView | null;
  readonly createdAt?: number | null;
  readonly startedAt?: number | null;
  readonly completedAt?: number | null;
};

/** One task, as a person sees it. */
export type TaskView<TDetail = unknown> = {
  readonly board: string;
  readonly id: string;
  /** Its title, else its goal, else its id. */
  readonly title: string;
  readonly goal: string | null;
  readonly assignee: string | null;
  /**
   * The status as stored, which is what a person sees: `queued`, `running`,
   * `waiting`, `done`, `failed` or `cancelled`. A word this version doesn't
   * know is kept as stored.
   */
  readonly status: TaskStatus | (string & {});
  /**
   * Its oldest open user hold: what it asks (`ask.kind`, `ask.prompt`), where
   * the answer goes, whether it can be answered here, and what the reader
   * found for it. `null` when nothing waits on the user: a `waiting` task
   * with a `hold` is *waiting on you*; one without waits on something else.
   */
  readonly hold: InboxHold<TDetail> | null;
  /** Every open user hold, oldest first. Empty on a terminal row. */
  readonly holds: readonly InboxHold<TDetail>[];
  readonly error: string | null;
  /** Its worker's last one-line progress note. */
  readonly statusNote: string | null;
  /** What its runs spent (`taskSpendView`), or `null` before it runs or when the stored spend can't be read. */
  readonly spend: TaskSpendView | null;
  /** The harness its runs last reported, or `null`. */
  readonly harness: string | null;
  /** The model its runs last called, or `null`. */
  readonly model: string | null;
  /** Epoch ms; `null` where the row has none. */
  readonly times: {
    readonly createdAt: number | null;
    readonly updatedAt: number | null;
    readonly startedAt: number | null;
    readonly completedAt: number | null;
  };
};

/**
 * A row's spend as a view. `listTasks` publishes it folded already, and that
 * is kept as it is (folding it again would read no requests and lose it); a
 * raw row's stored ledger is folded here. `null` when it is neither, since a
 * view never throws on a row.
 */
function spendOf(row: TaskViewInput, status: string): TaskSpendView | null {
  const folded = taskSpendViewSchema.safeParse(row.spend);
  if (folded.success) return folded.data;
  try {
    return taskSpendView({ spend: (row.spend ?? undefined) as Task["spend"], status: status as Task["status"] });
  } catch {
    return null;
  }
}

/**
 * A task as a person sees it: its stored status, what it waits on the
 * user for, its spend, its harness and its times.
 *
 * @param holds The row's holds from its Inbox item (`inboxItems`), when the
 *   caller has one: they also carry a stop found in the row's open run that
 *   the row hasn't recorded yet, and know where each answer goes. Without
 *   them the view reads the row's own record through the Inbox's hold read,
 *   so a row holding a question waits on you whether or not the caller did
 *   the Inbox read; those holds say they can't be answered from here.
 */
export function taskView<TDetail = unknown>(row: TaskViewInput, holds?: readonly InboxHold<TDetail>[]): TaskView<TDetail> {
  const parsed = taskStatusSchema.safeParse(row.status);
  const status = parsed.success ? parsed.data : row.status;
  const terminal = parsed.success && isTerminalStatus(parsed.data);
  const open = terminal
    ? []
    : [...(holds ?? openUserHolds<TDetail>({ ...row, status }, () => null))].sort((a, b) => a.openedAt - b.openedAt);
  const spend = spendOf(row, status);
  return {
    board: row.board,
    id: row.id,
    title: taskTitle(row) ?? row.id,
    goal: row.goal ?? null,
    assignee: row.assignee ?? null,
    status,
    hold: open[0] ?? null,
    holds: open,
    error: row.error ?? null,
    statusNote: row.statusNote ?? null,
    spend,
    harness: spend?.harness ?? null,
    model: spend?.model ?? null,
    times: {
      createdAt: row.createdAt ?? null,
      updatedAt: row.updatedAt ?? null,
      startedAt: row.startedAt ?? null,
      completedAt: row.completedAt ?? null,
    },
  };
}

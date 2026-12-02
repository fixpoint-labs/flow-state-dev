// FIX-658; FIX-963.
/**
 * Per-task item attribution — the single shared algorithm consumed
 * by both the substrate (`task.items()` via `@flow-state-dev/orchestration`) and the
 * UI (`<TaskPlan />` / `<RequestGroupRenderer>` via `@flow-state-dev/ui`), so
 * the two always return the same answer.
 *
 * Attribution is by the `taskId` stamped on each item at emit time (set by a
 * worker scope via `ctx._markTaskScope`), not by timestamp windows. Timestamp
 * windowing could not separate concurrent producers: while a worker is still
 * in its loop its window is open `[claimed, now)`, so a sibling worker's whole
 * lifecycle fell inside it. The emit-time stamp captures the worker's active
 * task directly, so concurrent siblings and sequential turns of one worker are
 * always disjoint.
 *
 * Collection scoping: items carry only `taskId`, not a collection id. A pass
 * scoped to `collectionId` learns which task ids belong to that collection
 * from the `task-change` data records already in the log (keyed by
 * `${collectionId}/${taskId}`), then keeps only items whose `taskId` is in
 * that set. Task ids are unique per collection; the rare nested-board case
 * where an inner and outer collection reuse the same task id is the one place
 * this can over-include, which the previous timestamp model also could not
 * resolve.
 *
 * Substrate records are always excluded — they are the board's own
 * emissions, not the worker's, even though they are emitted inside a worker
 * scope and so carry a `taskId`. Three types qualify:
 * `task-change` and `task-board-meta` (status grouping / mounting
 * `<TaskPlan />`), and `task-board-recorder-failure` (the board
 * failed to announce a result it had already saved).
 *
 * The test for membership is *whose* event it is, not what it looks like. A
 * recorder failure is stamped with the task it was recording, so a reader
 * asking "what did this worker produce?" would otherwise be handed the
 * board's own bookkeeping trouble as though the worker had emitted it — and
 * the worker may well have succeeded. Anything a task-scoped block emits
 * ABOUT the substrate rather than as the worker's work belongs on this list.
 */
import type { OutputItem, DataItem } from "./types";

/** The `dataType` of the data item a task board emits on every task lifecycle transition. */
export const TASK_CHANGE_DATA_TYPE = "task-change";
/** The `dataType` of the data item a task board's meta blocks emit. */
export const TASK_BOARD_META_DATA_TYPE = "task-board-meta";
/**
 * Mirrors `TASK_BOARD_RECORDER_FAILURE_DATA_TYPE` in
 * `@flow-state-dev/orchestration`. Duplicated as a literal for the same reason
 * the two above are: this package is the zero-dependency layer and cannot
 * import the producer.
 */
const TASK_BOARD_RECORDER_FAILURE_DATA_TYPE = "task-board-recorder-failure";

type TaskChangeData = {
  collectionId?: string;
  taskId?: string;
  kind?: string;
};

function isDataItem(item: OutputItem): item is DataItem {
  return item.type === "data";
}

/**
 * True for data records the substrate emitted about itself — `<TaskPlan />` status
 * grouping, the board component's mount, and a recorder that could not
 * announce a result it had saved. Never part of a task's item bucket.
 */
function isSubstrateRecord(item: OutputItem): boolean {
  return (
    isDataItem(item) &&
    (item.dataType === TASK_CHANGE_DATA_TYPE ||
      item.dataType === TASK_BOARD_META_DATA_TYPE ||
      item.dataType === TASK_BOARD_RECORDER_FAILURE_DATA_TYPE)
  );
}

/**
 * The set of task ids that belong to `collectionId`, learned from its
 * `task-change` events. Used to scope attribution to one collection when items
 * only carry a bare `taskId`.
 */
function collectionTaskIds(
  items: readonly OutputItem[],
  collectionId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const item of items) {
    if (!isDataItem(item)) continue;
    if (item.dataType !== TASK_CHANGE_DATA_TYPE) continue;
    const data = item.value as TaskChangeData;
    if (data.collectionId !== collectionId) continue;
    if (data.taskId === undefined) continue;
    ids.add(data.taskId);
  }
  return ids;
}

/**
 * Group the items emitted under each task of `collectionId`, in stream order.
 * Every returned item belongs to exactly one task; concurrent siblings and
 * sequential turns are disjoint by construction. Items with no `taskId`
 * (emitted outside any task scope) and substrate records are excluded.
 */
export function attributeItemsToTasks(
  items: readonly OutputItem[],
  collectionId: string,
): Map<string, OutputItem[]> {
  const ids = collectionTaskIds(items, collectionId);
  const buckets = new Map<string, OutputItem[]>();
  if (ids.size === 0) return buckets;

  for (const item of items) {
    if (isSubstrateRecord(item)) continue;
    const taskId = item.taskId;
    if (taskId === undefined || !ids.has(taskId)) continue;
    let bucket = buckets.get(taskId);
    if (bucket === undefined) {
      bucket = [];
      buckets.set(taskId, bucket);
    }
    bucket.push(item);
  }

  return buckets;
}

/**
 * Items emitted under `(collectionId, taskId)`, in stream order. Returns `[]`
 * when the task has no `task-change` events in the log (never claimed).
 * Unions all attempts of a re-claimed task — the second claim emits items
 * stamped with the same `taskId`.
 */
export function itemsForTask(
  items: readonly OutputItem[],
  collectionId: string,
  taskId: string,
): readonly OutputItem[] {
  const ids = collectionTaskIds(items, collectionId);
  if (!ids.has(taskId)) return [];

  const result: OutputItem[] = [];
  for (const item of items) {
    if (isSubstrateRecord(item)) continue;
    if (item.taskId !== taskId) continue;
    result.push(item);
  }
  return result;
}

/**
 * The set of `item.id` for every item owned by some task, across all
 * collections. The chat-level `<RequestGroupRenderer>` uses this to skip items
 * that belong to a task so they render inside the task's `<TaskPlan />`
 * expansion only, not also inline in the thread. Substrate records are
 * excluded — they mount/group the board, or report on the board's own
 * bookkeeping, rather than belonging to a task.
 *
 * Unlike the other two helpers, this does NOT gate on a collection's
 * `task-change` task ids: it is collection-agnostic by design (the chat thread
 * dedups across every board at once), and any item carrying a `taskId` was
 * stamped under a real worker scope — which always emits `task-change` events
 * for the task — so there is no orphaned-`taskId` case to guard against.
 */
export function collectAttributedItemIds(
  items: readonly OutputItem[],
): Set<string> {
  const owned = new Set<string>();
  for (const item of items) {
    if (item.taskId === undefined) continue;
    if (isSubstrateRecord(item)) continue;
    owned.add(item.id);
  }
  return owned;
}

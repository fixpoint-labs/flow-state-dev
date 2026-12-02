// FIX-660.
/**
 * Wake filters for callers waiting on a task collection.
 *
 * Pair these with `.waitForCondition`'s `wakeOn` option so the predicate
 * is only re-evaluated when an item that could plausibly change its
 * truth value fans out. Without a wake filter, every item event
 * (`resource_change`, `block_trace`, sibling `task-change` for other
 * collections) wakes every subscribed worker — at `eventActors`
 * default `concurrency: 16` and an actor body that patches the
 * workspace on every entry, the per-event scan cost compounds into
 * visible multi-second idle gaps between actor invocations.
 */
import type { DataItem } from "@flow-state-dev/core/items";
import type { RuntimeItem } from "@flow-state-dev/core/internal";
import type { TaskChangeEvent } from "./change-event";
import { TASK_CHANGE_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";

/**
 * Wake filter matching `task-change` data items for a specific
 * collection. Returns false for every other item type and for
 * `task-change` items targeting a different collection. Cheap: two
 * equality checks plus a single field read.
 *
 * A `RuntimeItem` predicate is a valid `wakeOn` (that slot is `OutputItem`).
 *
 * @example
 *   .waitForCondition(
 *     whenBoardClaimable(collection),
 *     {
 *       timeoutMs: Math.max(idlePollMs * 100, 50),
 *       wakeOn: onTaskChangeFor(collection.collectionId),
 *     }
 *   )
 */
export function onTaskChangeFor(
  collectionId: string
): (item: RuntimeItem) => boolean {
  return (item) => {
    if (item.type !== "data") return false;
    const d = item as DataItem;
    if (d.dataType !== TASK_CHANGE_DATA_TYPE) return false;
    return (d.value as unknown as TaskChangeEvent).collectionId === collectionId;
  };
}

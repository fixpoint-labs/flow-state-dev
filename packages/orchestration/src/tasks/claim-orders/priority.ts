// FIX-1005.
/**
 * `priorityClaimOrder` — picks the highest-`priority` `pending` task with
 * deps satisfied. Higher numeric priority wins; ties break on
 * ascending `createdAt`.
 *
 * Tasks with `priority === undefined` are treated as priority `0` for
 * comparison — a deliberate choice so unprioritized tasks slot in
 * after explicitly-prioritized ones rather than being skipped.
 *
 * This claim order orders; it does not narrow. Its `isReady` eligibility
 * conjunct was a restatement of the substrate's own admission rule and came
 * out — a claim order carrying its own copy is one that stops
 * recovering abandoned work the day that rule widens.
 */
import type { Task } from "../schema/task";
import { defaultOrder } from "../collection/internal";
import type { ClaimOrder } from "./types";

function priorityOf(task: Task): number {
  return task.priority ?? 0;
}

export const priorityClaimOrder: ClaimOrder = {
  async claim(collection, workerId) {
    return collection.claim(workerId, {
      order: (a, b) => {
        const dp = priorityOf(b) - priorityOf(a);
        return dp !== 0 ? dp : defaultOrder(a, b);
      },
    });
  },
};

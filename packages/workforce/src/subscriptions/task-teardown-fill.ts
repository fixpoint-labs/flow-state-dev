/**
 * A failed or cancelled task's subscriptions end when its conversation hears
 * the ending: Workforce's `taskSettled` fill. Nobody is left to hear that
 * task's events. A completed task's stay, so its session hears its pull
 * request until the pull request closes (`endTaskSubscriptions`).
 *
 * The task's Pull Request workstreams end too, not done (FIX-3315): first, while their follows
 * still name the task.
 *
 * The reach is today's: a notice the conversation hears, on its own board.
 * A refused turn raises no `taskSettled`, so it ends nothing.
 */
import { handler } from "@flow-state-dev/core";
import { taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import { CONVERSATION_LEDGER_ID } from "../conversation-board/ledger";
import { subscriptionResources } from "./rows";
import { endTaskSubscriptions } from "./subscribe";
import { endTaskWorkstreams } from "../service-flows/github/pull-request-workstream";

/** The fill. Throws when the sweep fails, which leaves the notice owed. */
export const endTaskSubscriptionsFill = handler({
  name: "workforce-end-task-subscriptions",
  inputSchema: taskSettledHook.inputSchema,
  resources: subscriptionResources,
  execute: async ({ notice, board }: TaskSettledValue, ctx) => {
    if (board.boardId !== CONVERSATION_LEDGER_ID) return {};
    if (notice.ending === "errored" || notice.ending === "cancelled") {
      await endTaskWorkstreams(ctx, notice.taskId, notice.ending);
      await endTaskSubscriptions(ctx, notice.taskId, notice.ending, notice.attempt);
    }
    return {};
  }
});

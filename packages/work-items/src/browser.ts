/**
 * `@flow-state-dev/work-items/browser`: what a screen needs to show an item and look at it again.
 * Holds no block, so it's safe in a browser bundle.
 */
import { viewRef, type Client, type ViewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { BlockDefinition, ViewDefinition } from "@flow-state-dev/core/types";
import type { ZodType } from "zod";
import { ITEM_TASKS_VIEW, LISTED_ITEMS_VIEW, LOOK_ACTION, NAMED_ITEMS_VIEW, NEEDS_YOU_COUNT_VIEW, NEEDS_YOU_VIEW, CONVERSATION_VIEW, WORK_ITEM_FLOW, WORK_ITEM_VIEW } from "./names";
import type { WorkItem, WorkItemRef } from "./record";
import type { WorkItemViews } from "./views";

export { ADD_BY_HAND_ACTION, FOLLOW_ACTION, NEEDS_YOU_COUNT_VIEW, WORK_ITEM_FLOW } from "./names";
export type { WorkItem, WorkItemRef } from "./record";
export type { ListedWorkItem, WorkItemList, WorkItemTask } from "./views";

/** How long {@link lookAtWorkItem} waits for the source. */
const LOOK_WAIT_MS = 75_000;

type ItemView<TFacts> = ViewDefinition<BlockDefinition<ZodType<WorkItemRef>, ZodType<WorkItem<TFacts> | null>>, "org">;

/** An item, live: `useView(workItemView<PullRequestFacts>(), { type, key })`. Null when there's none in this org. */
export const workItemView = <TFacts = unknown>(): ViewRef<ItemView<TFacts>> => viewRef<ItemView<TFacts>>(WORK_ITEM_FLOW, WORK_ITEM_VIEW);

/** Every open item that's for somebody, and as many done and observed ones as asked for, live. */
export const workItemListView = viewRef<WorkItemViews[typeof LISTED_ITEMS_VIEW]>(WORK_ITEM_FLOW, LISTED_ITEMS_VIEW);
/** The items named, live, each as the list has it. One with no record is left out. */
export const namedWorkItemsView = viewRef<WorkItemViews[typeof NAMED_ITEMS_VIEW]>(WORK_ITEM_FLOW, NAMED_ITEMS_VIEW);
/** What waits on the user, live: one entry for each item with a question or a new goal for them. */
export const workItemsNeedYouView = viewRef<WorkItemViews[typeof NEEDS_YOU_VIEW]>(WORK_ITEM_FLOW, NEEDS_YOU_VIEW);
/** The user's own tasks for items, live. */
export const workItemTasksView = viewRef<WorkItemViews[typeof ITEM_TASKS_VIEW]>(WORK_ITEM_FLOW, ITEM_TASKS_VIEW);
/** The session where the user's orchestrator for an item runs, live. Null when they never started it. */
export const workItemConversationView = viewRef<WorkItemViews[typeof CONVERSATION_VIEW]>(WORK_ITEM_FLOW, CONVERSATION_VIEW);

/**
 * Look at an item's source again, with the caller's own access, and wait for the item as it then
 * stands. `lookFailed` says why, when this look couldn't read it. Null when there's no such item in
 * this org. A look already running elsewhere is no failure: each runs in a session of its own, and
 * an older answer never replaces a newer one. A screen that reads {@link workItemView} updates by
 * itself.
 *
 * @throws Error when the look itself doesn't finish.
 */
export async function lookAtWorkItem<TFacts = unknown>(client: Pick<Client, "flow">, item: WorkItemRef): Promise<WorkItem<TFacts> | null> {
  const sent = await client.flow(WORK_ITEM_FLOW).send(LOOK_ACTION, { type: item.type, key: item.key }, { sessionId: oneOffSessionId() });
  const settled = await sent.result({ timeoutMs: LOOK_WAIT_MS });
  if (settled.status !== "completed") throw new Error(settled.error?.message ?? `The look ended ${settled.status}.`);
  return settled.output as WorkItem<TFacts> | null;
}

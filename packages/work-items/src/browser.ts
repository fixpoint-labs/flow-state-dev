/**
 * `@flow-state-dev/work-items/browser`: what a screen needs to show an item and look at it again.
 * Holds no block, so it's safe in a browser bundle.
 */
import { viewRef, type Client, type ViewRef } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { BlockDefinition, ViewDefinition } from "@flow-state-dev/core/types";
import type { ZodType } from "zod";
import { LOOK_ACTION, WORK_ITEM_FLOW, WORK_ITEM_VIEW } from "./names";
import type { WorkItem, WorkItemRef } from "./record";

export type { WorkItem, WorkItemRef } from "./record";

/** How long {@link lookAtWorkItem} waits for the source. */
const LOOK_WAIT_MS = 75_000;

type ItemView<TFacts> = ViewDefinition<BlockDefinition<ZodType<WorkItemRef>, ZodType<WorkItem<TFacts> | null>>, "org">;

/** An item, live: `useView(workItemView<PullRequestFacts>(), { type, key })`. Null when there's none in this org. */
export const workItemView = <TFacts = unknown>(): ViewRef<ItemView<TFacts>> => viewRef<ItemView<TFacts>>(WORK_ITEM_FLOW, WORK_ITEM_VIEW);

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

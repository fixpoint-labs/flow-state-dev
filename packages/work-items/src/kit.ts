/**
 * The work items kit, and how a task opens an item.
 *
 * `workItems()` goes in an app's list of kits, beside `workforce()`, which it needs: only Workforce
 * knows how a message reaches a session. Another kit adds a kind of work through the `types` slot.
 */
import { defineKit, slot } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { OPEN_ENTRY, workItemFlow } from "./flow";
import { WORK_ITEM_FLOW } from "./names";
import { itemSessionId, makeOrFind, principalOf, workItemRefSchema, type WorkItemRef } from "./record";
import { isWorkItemType, type DefinedWorkItemType } from "./type";

/** The work items kit. It takes no options. */
export const workItems = defineKit({
  name: "work-items",
  requires: [workforce],
  slots: {
    /** The kinds of work, each from `defineWorkItemType`, under its own name. */
    types: slot.keyed(z.custom<DefinedWorkItemType>(isWorkItemType, { message: "a work item type is what `defineWorkItemType` returns" })),
  },
  contributes: ({ slots }) => {
    for (const [name, type] of Object.entries(slots.types)) {
      if (type.name !== name) throw new Error(`work items: the type "${type.name}" is filled under "${name}". Fill it under its own name.`);
    }
    return { [workforce.slots.flows]: { [WORK_ITEM_FLOW]: (installation: WorkerInstallation) => [workItemFlow(slots.types, installation)] } };
  },
  install: () => ({ flows: [] }),
});

/**
 * Make or find the item for a piece of work, as the user the calling block runs as. The item's
 * own session then looks at the source, so the caller never waits on it. Safe to call again: it
 * makes whatever is missing, and looks again.
 *
 * Another user's item is only found. Their session already listens for it.
 *
 * The block declares `resources: workItemResources`.
 *
 * @throws Error when the record or its session can't be made, such as in an app without the
 *   work items kit, or for a type it doesn't have.
 */
export async function openWorkItem(ctx: BlockContext, item: WorkItemRef): Promise<void> {
  const { type, key } = workItemRefSchema.parse(item);
  const principal = principalOf(ctx);
  const record = await makeOrFind(ctx, { type, key }, principal.userId);
  if (record.forUser !== principal.userId) return;
  const sent = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: OPEN_ENTRY,
    flowKind: WORK_ITEM_FLOW,
    session: { id: await itemSessionId(principal, { type, key }), state: { type, key } },
    payload: {},
    from: "open-work-item",
  });
  if (!sent.ok) throw new Error(`the ${type} "${key}" isn't followed: ${sent.refused}: ${sent.detail}`);
}

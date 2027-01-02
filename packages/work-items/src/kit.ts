/**
 * The work items kit, and how a task opens an item.
 *
 * `workItems()` goes in an app's list of kits, beside `workforce()`, which it needs: only Workforce
 * knows how a message reaches a session. Another kit adds a kind of work through the `types` slot.
 */
import { defineKit, defineMixin, slot } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { OPEN_ENTRY, workItemFlow } from "./flow";
import { WORK_ITEM_FLOW } from "./names";
import { itemId, itemSessionId, makeOrFind, principalOf, workItemRefSchema, workItemResources, type WorkItemRef } from "./record";
import { workItemTools } from "./tools";
import { isWorkItemType, type DefinedWorkItemType } from "./type";

/** The mixin a worker picks the four tools through, in its file: `mixins: { workItems: [tools] }`. */
const WORK_ITEMS_MIXIN = "workItems";

/**
 * The work items kit. It also hands out the four item tools, for every item: a worker has them when
 * its file says `mixins: { workItems: [tools] }`. {@link workItemTools} builds a set with a limit.
 */
export const workItems = defineKit({
  name: "work-items",
  requires: [workforce],
  config: z
    .object({
      /** The model that reads what a user typed, before a model starts, cancels or reopens an item for them: one model id, as an evaluator takes. Left out, those are only the user's buttons. */
      judgeModel: z.string().min(1).optional(),
    })
    .strict(),
  slots: {
    /** The kinds of work, each from `defineWorkItemType`, under its own name. */
    types: slot.keyed(z.custom<DefinedWorkItemType>(isWorkItemType, { message: "a work item type is what `defineWorkItemType` returns" })),
  },
  contributes: ({ config, slots }) => {
    for (const [name, type] of Object.entries(slots.types)) {
      if (type.name !== name) throw new Error(`work items: the type "${type.name}" is filled under "${name}". Fill it under its own name.`);
    }
    const { judgeModel } = config;
    const tools = workItemTools({ types: slots.types, ...(judgeModel === undefined ? {} : { judgeModel }) });
    return {
      [workforce.slots.flows]: { [WORK_ITEM_FLOW]: (installation: WorkerInstallation) => [workItemFlow(slots.types, installation, judgeModel)] },
      [workforce.slots.uses]: [defineMixin({ name: WORK_ITEMS_MIXIN, resources: workItemResources, presets: { tools: { tools: [...tools] } } })],
    };
  },
  install: () => ({ flows: [] }),
});

/** How a task and an item belong together: it's `for` the item, `opened` it, or `workedOn` it. */
type WorkItemTaskLink = "for" | "opened" | "workedOn";

/**
 * A task's link to an item, as what to put in the task's `metadata`. One key for each item, so two
 * links never overwrite each other. It points at the item and proves nothing: a model can edit a
 * task's details, so nobody may do more because of one.
 */
const workItemTaskLink = (item: WorkItemRef, link: WorkItemTaskLink): Record<string, WorkItemTaskLink> => ({ [`workItem:${itemId(item)}`]: link });

/** The task a run works, for {@link openWorkItem} to link to the item. */
export interface OpeningTask {
  readonly id: string;
  /** Add to the task's `metadata`, on its own board. */
  readonly patchMetadata: (patch: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Make or find the item for a piece of work, as the user the calling block runs as. The item's
 * own session then looks at the source, so the caller never waits on it. Safe to call again: it
 * makes whatever is missing, and looks again.
 *
 * With a `task`, that task then says it opened the item, or worked on it when something else did.
 *
 * Another user's item is only found. Their session already listens for it.
 *
 * The block declares `resources: workItemResources`.
 *
 * @throws Error when the record or its session can't be made, such as in an app without the
 *   work items kit, or for a type it doesn't have.
 */
export async function openWorkItem(ctx: BlockContext, item: WorkItemRef, task?: OpeningTask): Promise<void> {
  const { type, key } = workItemRefSchema.parse(item);
  const principal = principalOf(ctx);
  const record = await makeOrFind(ctx, { type, key }, principal.userId, task?.id ?? null);
  // Only a pointer, so an item never goes unfollowed for the want of one.
  await task?.patchMetadata(workItemTaskLink({ type, key }, record.added?.task === task.id ? "opened" : "workedOn")).catch((error: unknown) => {
    console.warn(`[work-items] task ${task.id} doesn't say which ${type} it's about: ${errorText(error)}`);
  });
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

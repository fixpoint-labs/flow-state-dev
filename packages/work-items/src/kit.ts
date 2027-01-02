/**
 * The work items kit, and how a task opens an item.
 *
 * `workItems()` goes in an app's list of kits, beside `workforce()`, which it needs: only Workforce
 * knows how a message reaches a session. Another kit adds a kind of work through the `types` slot.
 */
import { defineKit, defineMixin, handler, slot } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import type { WorkerInstallation } from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import { z } from "zod";
import { TASK_LINK, taskLinkKey, type WorkItemTaskLink } from "./filing";
import { workItemFlow } from "./flow";
import { WORK_ITEM_FLOW } from "./names";
import { orchestratorFlow } from "./orchestrator";
import { isOpen, itemsWaitingOn, makeOrFind, principalOf, refOfId, workItemRefSchema, workItemResources, type WorkItemRef } from "./record";
import { ORCHESTRATOR_FLOW } from "./runs";
import { workItemTools } from "./tools";
import { ISSUE, issueType, type CodingOptions } from "./issue";
import { isWorkItemType, type Built, type DefinedWorkItemType } from "./type";
import type { WorkItemTypes } from "./writes";
import { enterItem, OPEN_ENTRY, WAKE_ENTRY } from "./wake";

/** The mixin a worker picks the four tools through, in its file: `mixins: { workItems: [tools] }`. */
const WORK_ITEMS_MIXIN = "workItems";

/** A hired worker's task ended: the item it was filed for hears that, so its orchestrator reads the task and goes on. */
const tellItsItem = handler({
  name: "work-item-task-ended",
  inputSchema: taskSettledHook.inputSchema,
  execute: async ({ task }: TaskSettledValue, ctx) => {
    for (const [key, link] of Object.entries(task.metadata ?? {})) {
      if (!key.startsWith(TASK_LINK) || link !== ("for" satisfies WorkItemTaskLink)) continue;
      const item = workItemRefSchema.safeParse(refOfId(key.slice(TASK_LINK.length)));
      // A wake that fails doesn't keep the ending owed: whatever wakes the item next reads its tasks again.
      if (item.success) await enterItem(ctx, item.data, WAKE_ENTRY, { messages: [] }, "work-item-task-ended").catch((error: unknown) => console.warn(`[work-items] task ${task.id} ended, and its item wasn't told: ${errorText(error)}`));
    }
    return {};
  },
});

/**
 * The work items kit. It also hands out the four item tools, for every item: a worker has them when
 * its file says `mixins: { workItems: [tools] }`. {@link workItemTools} builds a set with a limit.
 */
export const workItems = defineKit({
  name: "work-items",
  requires: [workforce],
  config: z
    .object({
      /** The evaluation model, by id, that checks what a model wants to do: start, cancel or reopen an item because of what a user typed, or change an issue's criteria. Left out, those are only the user's buttons, and there's no `issue` type. */
      judgeModel: z.string().min(1).optional(),
      /** The model that answers whoever writes to an item's orchestrator, and that plans and judges an issue. Another type's steps use whatever their own blocks say. */
      model: z.string().min(1).default("intent/chat"),
      /** The worker, by id, that an orchestrator writes to about another item when nobody runs that one: the worker your users talk to most. Left out, it tells its user. */
      contact: z.string().min(1).optional(),
      /** How the app's coders are found and read, for the `issue` type: the worker flow they run on, and a block that reads what one's finished task changed. Left out, an issue goes to any hired worker, and is judged by what they answered. */
      coding: z.object({ flow: z.string().min(1), changes: z.custom<Built>().optional() }).strict().optional(),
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
    const { judgeModel, model, contact, coding } = config;
    const judging = judgeModel === undefined ? {} : { judgeModel };
    // An app's own type of that name takes its place.
    const types: WorkItemTypes =
      judgeModel === undefined || Object.hasOwn(slots.types, ISSUE) ? slots.types : { ...slots.types, [ISSUE]: issueType({ types: () => types, model, judgeModel, ...(coding === undefined ? {} : { coding: coding as CodingOptions }) }) };
    const tools = workItemTools({ types, ...judging });
    return {
      [workforce.slots.flows]: {
        [WORK_ITEM_FLOW]: (installation: WorkerInstallation) => [workItemFlow(types, installation, judgeModel)],
        [ORCHESTRATOR_FLOW]: (installation: WorkerInstallation) => [orchestratorFlow({ types, installation, model, ...judging, ...(contact === undefined ? {} : { contact }) })],
      },
      [workforce.slots.hooks.taskSettled]: [tellItsItem],
      [workforce.slots.uses]: [defineMixin({ name: WORK_ITEMS_MIXIN, resources: workItemResources, presets: { tools: { tools: [...tools] } } })],
    };
  },
  install: () => ({ flows: [] }),
});

/** The task a run works, for {@link openWorkItem} to link to the item. */
export interface OpeningTask {
  readonly id: string;
  /** What the task's `metadata` holds now. The item it's `for`, when it names one, goes above the one it opens. */
  readonly metadata?: () => Promise<Readonly<Record<string, unknown>> | undefined>;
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
 * Another user's item is only found. Their session already listens for it. One that was for nobody becomes this user's.
 *
 * With `start`, its orchestrator starts by itself, unless it ever ran before: for work that this user's own task began.
 *
 * The block declares `resources: workItemResources`.
 *
 * @throws Error when the record or its session can't be made, such as in an app without the
 *   work items kit, or for a type it doesn't have.
 */
export async function openWorkItem(ctx: BlockContext, item: WorkItemRef, task?: OpeningTask, { start = false }: { readonly start?: boolean } = {}): Promise<void> {
  const { type, key } = workItemRefSchema.parse(item);
  const principal = principalOf(ctx);
  const record = await makeOrFind(ctx, { type, key }, principal.userId, task?.id ?? null);
  // Only a pointer, so an item never goes unfollowed for the want of one.
  await task?.patchMetadata({ [taskLinkKey({ type, key })]: (record.added?.task === task.id ? "opened" : "workedOn") satisfies WorkItemTaskLink }).catch((error: unknown) => {
    console.warn(`[work-items] task ${task.id} doesn't say which ${type} it's about: ${errorText(error)}`);
  });
  if (record.forUser !== principal.userId) return;
  await enterItem(ctx, { type, key }, OPEN_ENTRY, { start, under: await itemAbove(task, { type, key }) }, "open-work-item");
}

/** The item a task says it's `for`, when it says one. It points and proves nothing, so what's done with it is checked there. */
async function itemAbove(task: OpeningTask | undefined, opened: WorkItemRef): Promise<WorkItemRef | null> {
  const metadata = (await task?.metadata?.().catch(() => undefined)) ?? {};
  const named = Object.entries(metadata).filter(([key, link]) => key.startsWith(TASK_LINK) && key !== taskLinkKey(opened) && link === ("for" satisfies WorkItemTaskLink));
  return named.length === 1 ? (workItemRefSchema.safeParse(refOfId(named[0]![0].slice(TASK_LINK.length))).data ?? null) : null;
}

/**
 * Something happened at the source of a piece of work, seen from outside it, such as by a session that
 * watches everything in one place. The item is made for nobody when there's none, which starts nothing and calls no
 * model, and its source is looked at again. This user's items that are above it or wait on it then hear that.
 * While it's for nobody, it's also linked to each of this user's items that `names` lists.
 *
 * The block declares `resources: workItemResources`.
 *
 * @throws Error as {@link openWorkItem} does.
 */
export async function noticeWorkItem(ctx: BlockContext, item: WorkItemRef, names: readonly WorkItemRef[] = []): Promise<void> {
  const { type, key } = workItemRefSchema.parse(item);
  await makeOrFind(ctx, { type, key }, null, null);
  await enterItem(ctx, { type, key }, OPEN_ENTRY, { moved: true, names }, "notice-work-item");
}

/** Whether one of the running user's own open items waits on this one. The block declares `resources: workItemResources`. */
export async function isWaitedOn(ctx: BlockContext, item: WorkItemRef): Promise<boolean> {
  const { userId } = principalOf(ctx);
  return (await itemsWaitingOn(ctx, item)).some((other) => isOpen(other) && other.forUser === userId);
}

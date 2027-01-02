// FIX-3539.
/**
 * What a screen reads of many items at once, as live views of the work item flow: the list, what
 * waits on the user, their own tasks for items, and where they talk to an item's orchestrator.
 * Each run reads the records as they are, and nothing here is saved.
 */
import { defineView, handler } from "@flow-state-dev/core";
import { entriesAcrossSessions } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import { WORKER_TASK_BOARD_ID } from "@flow-state-dev/workforce";
import { conversationLedgerResources } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { linkedItem, workItemTaskLinkSchema } from "./filing";
import { LISTED_ITEMS_VIEW, MOST_LISTED, NAMED_ITEMS_VIEW, NEEDS_YOU_COUNT_VIEW, NEEDS_YOU_VIEW, ITEM_TASKS_VIEW, CONVERSATION_VIEW } from "./names";
import { factsOf, firstRecords, isOpen, itemId, openRecordsForSomebody, parentOf, refOfId, savedRecord, statusOf, titleOf, workItemRefSchema, workItemResources, workItemSchema, type WorkItemRecord } from "./record";
import { runSessionOf, runsResources } from "./runs";
import { roundsOf } from "./steps";
import { DEFAULT_ROUNDS, readsSource } from "./type";
import type { WorkItemTypes } from "./writes";

/** How many done and observed items a screen gets at a time. */
const LIST_PAGE = 50;

/** The most items one read may name. */
const MOST_NAMED = 200;

/** One item in the list. */
const listedItemSchema = workItemSchema.pick({ type: true, key: true, status: true, outcome: true, title: true, facts: true, priority: true, forUser: true, holder: true, milestone: true }).extend({
  /** How many times its milestone has run, and how often it may. */
  round: z.object({ now: z.number().int(), most: z.number().int() }).nullable(),
  /** What the item above it is called. */
  partOf: z.string().nullable(),
  /** What the running user has to answer on it, in words, or null. */
  waits: z.string().nullable(),
  changedAt: z.string().nullable(),
});
/** One item in the list. */
export type ListedWorkItem = z.infer<typeof listedItemSchema>;

const pageSchema = z.object({ items: z.array(listedItemSchema), /** Whether there are more than these. */ more: z.boolean() });
const listInputSchema = z.object({
  /** How many done and cancelled ones to answer, the most. 0 reads none. */
  closed: z.number().int().min(0).max(MOST_LISTED).default(0),
  observed: z.number().int().min(1).max(MOST_LISTED).default(LIST_PAGE),
});
const listSchema = z.object({
  /** The types this app has, in the order it lists them, each with what a screen needs to know of it. */
  types: z.array(
    z.object({
      name: z.string(),
      /** Whether an outside source says when its items are done. */
      hasSource: z.boolean(),
      milestones: z.array(z.object({ name: z.string(), rounds: z.number().int() })),
    }),
  ),
  /** Every open item that's for somebody. */
  open: z.array(listedItemSchema),
  /** Done and cancelled ones, in the order they're stored. */
  closed: pageSchema,
  /** Open ones that are for nobody, in the order they're stored. */
  observed: pageSchema,
});
/** What the list view answers. */
export type WorkItemList = z.infer<typeof listSchema>;

const userOf = (ctx: BlockContext): string => ctx.user.identity.userId ?? ctx.user.identity.id;

/** What `userId` has to answer on an item, or null. A question on an item that somebody stopped waits with it. */
function waitsOn(record: WorkItemRecord, userId: string): { id: string; why: string } | null {
  if (record.forUser !== userId || !isOpen(record)) return null;
  if (record.question !== null && record.holder !== null) return { id: `question-${record.question.number}`, why: record.question.text };
  // The same words proposed again are a new one.
  return record.proposedGoal === null ? null : { id: `goal-${record.proposedGoal.at}`, why: `A new goal waits for your yes: ${record.proposedGoal.text}` };
}

/** The views, by their names on the flow. */
export function listViews(types: WorkItemTypes) {
  const listed = async (ctx: BlockContext, record: WorkItemRecord): Promise<ListedWorkItem> => {
    const type = types[record.type];
    const parent = parentOf(record);
    const above = parent === null ? undefined : await savedRecord(ctx, refOfId(parent));
    return {
      type: record.type,
      key: record.key,
      status: statusOf(record),
      outcome: record.outcome,
      title: titleOf(record),
      facts: factsOf(record, type),
      priority: record.priority,
      forUser: record.forUser,
      holder: record.holder,
      milestone: record.milestone,
      round: type === undefined || record.milestone === null ? null : { now: record.rounds[record.milestone] ?? 0, most: roundsOf(type, record, record.milestone) },
      partOf: above === undefined ? null : titleOf(above),
      waits: waitsOn(record, userOf(ctx))?.why ?? null,
      changedAt: record.history.at(-1)?.at ?? record.lookedAt,
    };
  };
  const page = async (ctx: BlockContext, which: "closed" | "observed", limit: number) => {
    const { records, more } = await firstRecords(ctx, which, limit);
    return { items: await Promise.all(records.map((record) => listed(ctx, record))), more };
  };
  const list = handler({
    name: "work-item-list",
    inputSchema: listInputSchema,
    outputSchema: listSchema,
    resources: workItemResources,
    execute: async ({ closed, observed }, ctx) => ({
      types: Object.values(types).map((type) => ({
        name: type.name,
        hasSource: readsSource(type),
        milestones: Object.entries(type.milestones ?? {}).map(([name, { rounds }]) => ({ name, rounds: rounds ?? DEFAULT_ROUNDS })),
      })),
      open: await Promise.all((await openRecordsForSomebody(ctx)).map((record) => listed(ctx, record))),
      closed: closed === 0 ? { items: [], more: true } : await page(ctx, "closed", closed),
      observed: await page(ctx, "observed", observed),
    }),
  });

  const named = handler({
    name: "work-items-named",
    inputSchema: z.object({ items: z.array(workItemRefSchema).max(MOST_NAMED) }),
    outputSchema: z.array(listedItemSchema),
    resources: workItemResources,
    execute: async ({ items }, ctx) => {
      const records = await Promise.all(items.map((item) => savedRecord(ctx, item)));
      return Promise.all(records.flatMap((record) => (record === undefined ? [] : [listed(ctx, record)])));
    },
  });

  /** What waits on the running user. */
  const waiting = async (ctx: BlockContext) =>
    (await openRecordsForSomebody(ctx)).flatMap((record) => {
      const waits = waitsOn(record, userOf(ctx));
      const id = itemId(record);
      return waits === null ? [] : [{ id: `${id}:${waits.id}`, title: (titleOf(record) ?? record.key).slice(0, 200), why: waits.why.slice(0, 300), item: id }];
    });
  const needsYou = handler({
    name: "work-items-need-you",
    inputSchema: z.object({}),
    // The names other screens read the list by, whatever it's of.
    outputSchema: z.array(z.object({ id: z.string(), title: z.string(), why: z.string(), item: z.string() })),
    resources: workItemResources,
    execute: (_input, ctx) => waiting(ctx),
  });
  const needsYouCount = handler({ name: "work-items-need-you-count", inputSchema: z.object({}), outputSchema: z.number(), resources: workItemResources, execute: async (_input, ctx) => (await waiting(ctx)).length });

  const tasks = handler({
    name: "work-item-tasks",
    inputSchema: z.object({}),
    outputSchema: z.array(itemTaskSchema),
    resources: { ...conversationLedgerResources, ...workItemResources } as never,
    execute: async (_input, ctx) => {
      const linked = (await entriesAcrossSessions(ctx.resources, WORKER_TASK_BOARD_ID)).flatMap(({ session, value }) => {
        const task = value as unknown as Task;
        const links = Object.entries(task.metadata ?? {}).flatMap(([key, value]) => {
          const link = workItemTaskLinkSchema.safeParse(value);
          const item = linkedItem(key);
          return item !== undefined && link.success ? [{ item, link: link.data }] : [];
        });
        return links.length === 0 ? [] : [{ task, session, links }];
      });
      const items = new Map(linked.flatMap(({ links }) => links.map(({ item }) => [itemId(item), item] as const)));
      const titles = new Map(
        await Promise.all(
          [...items].map(async ([id, item]) => {
            const record = await savedRecord(ctx, item);
            return [id, record === undefined ? null : titleOf(record)] as const;
          }),
        ),
      );
      return linked.map(({ task, session, links }) => ({ task: task.id, session, title: task.title ?? task.goal, status: task.status, items: links.map(({ item, link }) => ({ ...item, link, title: titles.get(itemId(item)) ?? null })) }));
    },
  });

  const talk = handler({
    name: "work-item-talk",
    inputSchema: workItemRefSchema,
    outputSchema: z.object({ session: z.string() }).nullable(),
    resources: runsResources as never,
    execute: async ({ type, key }, ctx) => {
      const session = await runSessionOf(ctx, { type, key });
      return session === undefined ? null : { session };
    },
  });

  return {
    [LISTED_ITEMS_VIEW]: defineView({ scope: "user", block: list }),
    [NAMED_ITEMS_VIEW]: defineView({ scope: "user", block: named }),
    [NEEDS_YOU_VIEW]: defineView({ scope: "user", block: needsYou }),
    [NEEDS_YOU_COUNT_VIEW]: defineView({ scope: "user", block: needsYouCount }),
    [ITEM_TASKS_VIEW]: defineView({ scope: "user", block: tasks }),
    [CONVERSATION_VIEW]: defineView({ scope: "user", block: talk }),
  } as const;
}

const itemTaskSchema = z.object({
  task: z.string(),
  /** The conversation that filed it. */
  session: z.string(),
  title: z.string(),
  status: z.string(),
  /** The items it's for, opened or worked on. */
  items: z.array(workItemRefSchema.extend({ link: workItemTaskLinkSchema, title: z.string().nullable() })).min(1),
});
/** One of the user's tasks for an item. */
export type WorkItemTask = z.infer<typeof itemTaskSchema>;
/** The views, by name. */
export type WorkItemViews = ReturnType<typeof listViews>;

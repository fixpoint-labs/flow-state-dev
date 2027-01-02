/**
 * The orchestrators' own task board, one for each user, and the door to it. An orchestrator works
 * one task at a time for its item, in a session of its own that stays the same for as long as the
 * user has the item. The item's listening session is the only one that files it, writes to it or
 * cancels it, and it goes by the item: who has it, and under which start.
 *
 * A task takes about twenty messages in its life. Then it ends, and the next one carries on in the
 * same session, under the same start.
 */
import { dispatcher } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskBoard, taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import { defineTaskCollection, getOrCreateTaskCollection, isTerminalStatus, resolveResourceCollection, type Task, type TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import { unsubscribe } from "@flow-state-dev/workforce";
import { subscriptionsOf } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { WORK_ITEM_FLOW } from "./names";
import { committedRecord, isOpen, itemId, itemSessionId, principalOf, workItemRefSchema, writeRecord, type WorkItemRecord, type WorkItemRef } from "./record";
import { messageSchema, type ItemMessage } from "./wake";

/** The flow every orchestrator runs in. */
export const ORCHESTRATOR_FLOW = "orchestrator";
/** The entry a task reaches it by. */
export const RUN_ENTRY = "run";
/** Who a steer that only says "look again" is from. Nothing reads its words. */
export const NEWS = "work-item";

const RUNS = "work-item-runs";
// A task's ending is told at once to the listening session that filed it, which is on another flow than the run.
const runs = defineTaskCollection({ id: RUNS, scope: "user", delivery: { address: (_ctx, filer) => ({ session: { id: filer }, flowKind: WORK_ITEM_FLOW }) } });
/** What a block that reads the board declares. */
export const runsResources = { [RUNS]: runs };

/** What an orchestrator's task is given. */
export const runInputSchema = workItemRefSchema.extend({
  /** The item's number when it was started. Every write names it. */
  start: z.number().int(),
  /** What was said before this task was there to hear it. */
  messages: z.array(messageSchema).default([]),
});
/** {@link runInputSchema}'s type. */
type RunInput = z.infer<typeof runInputSchema>;

/** What the running orchestrator has: its item, and the start every write of its run names. Undefined in any other session. */
export const runHere = (ctx: BlockContext): { item: WorkItemRef; start: number } | undefined => z.object({ item: workItemRefSchema, start: z.number().int() }).safeParse(ctx.session.state).data;

/** The running user's board. */
export const runsOf = async (ctx: BlockContext): Promise<TaskCollectionRef> =>
  getOrCreateTaskCollection({ ctx, backing: "resource", collectionId: RUNS, collection: resolveResourceCollection(ctx, RUNS)! });

/** Hands each task to its item's orchestrator: one session for each item, under the session that listens for it. */
export const runsTaskBoard = taskBoard({
  name: "work-item-runs",
  boardId: RUNS,
  mode: "delegation",
  collection: runs,
  workers: {
    orchestrator: dispatcher({
      name: "work-item-run",
      type: "task",
      flowKind: ORCHESTRATOR_FLOW,
      action: RUN_ENTRY,
      session: { key: (task: z.infer<typeof taskWorkerInputSchema>) => `item:${itemId(workItemRefSchema.parse(task.input))}` },
    } as never),
  },
});

const runOf = (task: Task): RunInput | undefined => runInputSchema.safeParse(task.input).data;

/** The session where the running user's orchestrator for an item runs, or ran. Every task of one user for one item runs in the same one. */
export async function runSessionOf(ctx: BlockContext, item: WorkItemRef): Promise<string | undefined> {
  // The collection, not the board: a board reads only the tasks still in play.
  for (const ref of await resolveResourceCollection(ctx, RUNS)!.list()) {
    const task = ref.state as unknown as Task;
    const run = runOf(task);
    if (run?.type === item.type && run.key === item.key && task.run?.sessionId !== undefined) return task.run.sessionId;
  }
  return undefined;
}

/** What the listening session keeps: what was said while its task could take no more. */
export const unheardSchema = z.array(messageSchema).default([]);

/**
 * Bring the board in line with the item, and pass on what happened. A task of a run that no longer
 * has the item is cancelled. An item its user has gets a task when none is open. An open one
 * hears that something happened, and what was said.
 */
export async function passOn(ctx: BlockContext, item: WorkItemRef, messages: readonly ItemMessage[], news: boolean): Promise<void> {
  const { userId } = principalOf(ctx);
  const record = await committedRecord(ctx, item);
  const held = record !== undefined && isOpen(record) && record.holder === userId;
  const board = await runsOf(ctx);
  let open: Task | undefined;
  for (const task of board.list() as Task[]) {
    const run = runOf(task);
    if (run === undefined || run.type !== item.type || run.key !== item.key || isTerminalStatus(task.status)) continue;
    if (held && run.start === record.starts && open === undefined) open = task;
    else await board.cancel(task.id, held ? "The item was started again." : "Nobody runs the item under this start any more.");
  }
  // Somebody else has it now, and listens with their own access.
  if (record?.forUser !== userId && record?.forUser != null) await stopListening(ctx, item);
  const waiting = unheardSchema.parse(ctx.session.state.unheard);
  const said = [...waiting, ...messages];
  // What was said as the item was stopped is heard once its user starts it again.
  let unheard: ItemMessage[] = !held && record !== undefined && isOpen(record) && record.forUser === userId ? said : [];
  if (held && open === undefined) {
    const input: RunInput = { type: item.type, key: item.key, start: record.starts, messages: said };
    await board.createTask({ goal: `Run the ${item.type} "${record.title ?? item.key}".`, title: record.title ?? item.key, assignee: "orchestrator", input });
  } else if (held && open !== undefined) {
    unheard = [...said];
    while (unheard.length > 0) {
      const [{ from, by, text }] = unheard as [ItemMessage, ...ItemMessage[]];
      const sent = await board.steer!(open.id, { message: text, ...(from === "user" ? { from: "user", by } : { from: "service", by: `${ITEM_SENDER}${by}` }) });
      if (sent.outcome === "declined") break;
      unheard.shift();
    }
    if (news && said.length === 0) await board.steer!(open.id, { message: "Something changed.", from: "service", by: NEWS, joins: true });
  }
  if (waiting.length > 0 || unheard.length > 0) await ctx.session.patchState({ unheard } as never);
}

/** How a steer says which item's orchestrator wrote it. */
export const ITEM_SENDER = "the orchestrator of ";

async function stopListening(ctx: BlockContext, item: WorkItemRef): Promise<void> {
  const session = await itemSessionId(principalOf(ctx), item);
  for (const subscription of await subscriptionsOf(ctx).list()) {
    if (subscription.state.sessionId === session && subscription.state.enabled) await unsubscribe(ctx, subscription.state.id, "unsubscribed");
  }
}

/**
 * An orchestrator's task ended. One that took all the messages it could is followed by the next. One that failed, or that
 * somebody cancelled, lets go of the item if it still had it, and a failure says why. Nothing starts again by itself.
 */
export async function runEnded(ctx: BlockContext, item: WorkItemRef, taskId: string, ending: "completed" | "errored" | "cancelled", error: string | undefined): Promise<void> {
  if (ending !== "completed") {
    const board = await runsOf(ctx);
    await board.load?.([taskId]);
    const run = runOf((board.get(taskId) ?? {}) as Task);
    const { userId } = principalOf(ctx);
    if (run !== undefined) {
      const why = ending === "cancelled" ? "Its run was cancelled." : `Its run failed: ${error ?? "no reason was given"}`;
      await writeRecord(ctx, item, userId, (record: WorkItemRecord, at) =>
        isOpen(record) && record.holder === userId && record.starts === run.start ? { next: { ...record, holder: null, note: { text: why, at } }, what: why } : null);
    }
  }
  await passOn(ctx, item, [], false);
}

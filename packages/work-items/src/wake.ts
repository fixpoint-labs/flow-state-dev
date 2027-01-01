/**
 * Reaching an item's own listening session, the one door to its orchestrator. Everything that may
 * move an item goes through here: a start, an event, a user's words, a task that ended.
 */
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { WORK_ITEM_FLOW } from "./names";
import { itemSessionId, itemsWaitingOn, parentOf, principalOf, refOfId, savedRecord, workItemRefSchema, type WorkItemRecord, type WorkItemRef } from "./record";

/** The internal entry that looks at the source, then passes the news on. */
export const OPEN_ENTRY = "open";
/** What {@link OPEN_ENTRY} takes. */
export const openInputSchema = z.object({
  /** A task of this user's opened it, so its orchestrator starts by itself, once. */
  start: z.boolean().default(false),
  /** The item that task is for, which this one belongs under when it may. */
  under: workItemRefSchema.nullable().default(null),
  /** Something may have happened at the source that this user's other items wait on, whoever saves it first. */
  moved: z.boolean().default(false),
  /** The items its source names. Each of this user's own is linked to it. */
  names: z.array(workItemRefSchema).default([]),
});
/** The internal entry that only passes the news on. */
export const WAKE_ENTRY = "wake";
/** The internal entry that hears what came of filing a hired worker's task. */
export const FILED_ENTRY = "filed";

/** Something said to an item's orchestrator. */
export const messageSchema = z.object({
  /** `user`: the user it's for typed it. `item`: another item's orchestrator wrote it. */
  from: z.enum(["user", "item"]),
  /** The user's id, or the item's. */
  by: z.string(),
  text: z.string(),
});
/** {@link messageSchema}'s type. */
export type ItemMessage = z.infer<typeof messageSchema>;
/** What {@link WAKE_ENTRY} takes. */
export const wakeInputSchema = z.object({ messages: z.array(messageSchema).default([]) });

/** Run one of the item's own entries, in the running user's session for it. @throws when it can't be started. */
export async function enterItem(ctx: BlockContext, { type, key }: WorkItemRef, action: string, payload: unknown, from: string): Promise<void> {
  const sent = await dispatchThroughSeam(ctx, {
    type: "internal",
    action,
    flowKind: WORK_ITEM_FLOW,
    session: { id: await itemSessionId(principalOf(ctx), { type, key }), state: { type, key } },
    payload,
    from,
  });
  if (!sent.ok) throw new Error(`the ${type} "${key}" isn't followed: ${sent.refused}: ${sent.detail}`);
}

/**
 * Tell an item's listening session that the item changed, when the running user has one for it:
 * once they've started it. The item is saved already, so a wake that fails costs time and no more:
 * the next one reads the same.
 */
export async function tellItem(ctx: BlockContext, record: WorkItemRecord, entry: string = WAKE_ENTRY): Promise<void> {
  if (record.starts === 0 || record.forUser !== principalOf(ctx).userId) return;
  await enterItem(ctx, record, entry, entry === WAKE_ENTRY ? { messages: [] } : {}, "work-item-changed").catch((error: unknown) => {
    console.warn(`[work-items] the orchestrator of ${record.type} "${record.key}" wasn't told that it changed: ${errorText(error)}`);
  });
}

/** Tell the running user's items that depend on this one, the one above it and the ones that wait on it, that it ended or opened again. */
export async function tellDependents(ctx: BlockContext, record: WorkItemRecord): Promise<void> {
  const parent = parentOf(record);
  const above = parent === null ? undefined : await savedRecord(ctx, refOfId(parent));
  for (const each of [...(above === undefined ? [] : [above]), ...(await itemsWaitingOn(ctx, record))]) await tellItem(ctx, each);
}

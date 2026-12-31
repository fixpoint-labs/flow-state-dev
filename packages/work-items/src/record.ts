/**
 * The record: one per piece of work, in the org, at `work-items/<type>:<key>`. It outlives every
 * task and session that works on it.
 *
 * Only this package's functions write it. Opening makes it, and a look saves facts, outcome, time
 * and reason. Every rule is checked inside the write, against the record it's about to change. A
 * browser reads it through the flow's view, never directly, so its stored shape is no promise.
 */
import { defineResourceCollection, type DeclaredResources } from "@flow-state-dev/core";
import { readCommitted, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, JsonValue, ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { sha256Hex } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import type { DefinedWorkItemType } from "./type";

/** Which item: its type's name, and which one it is. */
export const workItemRefSchema = z.object({ type: z.string().min(1), key: z.string().min(1) });
/** {@link workItemRefSchema}'s type. */
export type WorkItemRef = z.infer<typeof workItemRefSchema>;

const lookFailedSchema = z.object({ why: z.string(), at: z.string() });

const recordSchema = workItemRefSchema.extend({
  status: z.literal("inProgress"),
  outcome: z.string().nullable(),
  cancelled: z.null(),
  forUser: z.string(),
  facts: z.custom<JsonValue>((value) => value !== undefined),
  lookedAt: z.string().nullable(),
  lookFailed: lookFailedSchema.nullable(),
  /** How many looks have saved. A look saves only while this is what it was before it read. */
  saves: z.number().int().nonnegative(),
});
type WorkItemRecord = z.infer<typeof recordSchema>;

/** What a reader gets of one item. */
export const workItemSchema = workItemRefSchema.extend({
  /** `done` once it has an outcome. */
  status: z.enum(["inProgress", "done"]),
  /** One of its type's outcomes, or null while it's open. */
  outcome: z.string().nullable(),
  /** The user whose task made it, and whose access it listens with. */
  forUser: z.string(),
  /** What its source last said, in its type's shape. Null before the first look that worked, or when this app can't read what was saved. */
  facts: z.unknown(),
  /** When its source last answered, as an ISO timestamp. */
  lookedAt: z.string().nullable(),
  /** Why the last look couldn't read the source, and when. Null once one works. */
  lookFailed: lookFailedSchema.nullable(),
});
/** One item, as a reader gets it. */
export type WorkItem<TFacts = unknown> = Omit<z.infer<typeof workItemSchema>, "facts"> & { facts: TFacts | null };

const WORK_ITEMS = "workItems";

/** What a block that opens or reads an item declares as its `resources`. Read and write through this package's functions, never the collection. */
export const workItemResources: DeclaredResources = {
  [WORK_ITEMS]: defineResourceCollection({
    pattern: "work-items/*",
    scope: "org",
    flowIsolation: false,
    prefetchMode: "lazy",
    stateSchema: recordSchema,
  }),
};

/** An item's id: its key encoded, since keys hold `/` and `#`. */
const itemId = ({ type, key }: WorkItemRef): string => `${type}:${encodeURIComponent(key)}`;

const recordsOf = (ctx: BlockContext): ResourceCollectionRef<WorkItemRecord> => {
  const records = (ctx.resources as unknown as Record<string, ResourceCollectionRef<WorkItemRecord> | undefined>)[WORK_ITEMS];
  if (records === undefined) throw new Error("this block reads work items: declare `resources: workItemResources` on it");
  return records;
};

/** The running user and org: from the verified principal, never from a call's input. */
export function principalOf(ctx: BlockContext): { userId: string; orgId: string } {
  const { userId, orgId } = ctx.session.identity;
  if (userId === undefined || orgId === undefined) throw new Error("a work item needs a user in an organization");
  return { userId, orgId };
}

/** Make the item's record, for `userId`, or find the one that's there. When two callers race, one record is made and both get it. */
export async function makeOrFind(ctx: BlockContext, item: WorkItemRef, userId: string): Promise<WorkItemRecord> {
  const ref = await recordsOf(ctx).getOrCreate(itemId(item), {
    type: item.type,
    key: item.key,
    status: "inProgress",
    outcome: null,
    cancelled: null,
    forUser: userId,
    facts: null,
    lookedAt: null,
    lookFailed: null,
    saves: 0,
  });
  return ref.state;
}

/** The record as this request reads it, or undefined when there's none. All a view may do: it writes nothing. */
export async function savedRecord(ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord | undefined> {
  return (await recordsOf(ctx).getOptional(itemId(item)))?.state;
}

/** The record as it's committed now, not as this request first read it, or undefined when there's none. */
export async function committedRecord(ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord | undefined> {
  const ref = await recordsOf(ctx).getOptional(itemId(item));
  return ref === undefined ? undefined : readCommitted(ref, (state) => state);
}

/** What a look came to: what the source said, or why it couldn't be read. */
export type LookResult = { readonly facts: JsonValue; readonly outcome: string | null } | { readonly failed: string };

/**
 * Save a look, unless a newer one has saved since it began: `saves` is the count it noted then.
 * Facts and outcome go in together. A failure keeps the facts, their time and the outcome. It isn't
 * counted either: it has no facts, so it must never send away a look that read some, such as a merge.
 *
 * @returns Whether it was saved.
 */
export async function saveLook(ctx: BlockContext, item: WorkItemRef, saves: number, look: LookResult): Promise<boolean> {
  const ref: ResourceRef<WorkItemRecord> = await recordsOf(ctx).get(itemId(item));
  const at = new Date().toISOString();
  const saved = await updateStateWith(ref, (state) => {
    if (state.saves !== saves) return { state, result: false };
    const next =
      "failed" in look
        ? { ...state, lookFailed: { why: look.failed, at } }
        : { ...state, facts: look.facts, outcome: look.outcome, lookedAt: at, lookFailed: null, saves: saves + 1 };
    return { state: next, result: true };
  });
  return saved === true;
}

/** What a reader gets of `record`. `type` is undefined when this app no longer has it. */
export function itemOf(record: WorkItemRecord, type: DefinedWorkItemType | undefined): WorkItem {
  // Saved facts are read in today's shape, or not at all: the next look fills them.
  const facts = record.facts === null ? undefined : type?.facts.safeParse(record.facts);
  return {
    type: record.type,
    key: record.key,
    status: record.outcome === null ? record.status : "done",
    outcome: record.outcome,
    forUser: record.forUser,
    facts: facts?.success === true ? facts.data : null,
    lookedAt: record.lookedAt,
    lookFailed: record.lookFailed,
  };
}

/**
 * Read an item from a block of any flow, or null when there's none in this org. It never asks the
 * source. The block declares `resources: workItemResources`.
 */
export async function readWorkItem<TFacts extends z.ZodTypeAny>(
  ctx: BlockContext,
  type: DefinedWorkItemType<TFacts, string>,
  key: string,
): Promise<WorkItem<z.output<TFacts>> | null> {
  const record = await savedRecord(ctx, { type: type.name, key });
  return record === undefined ? null : (itemOf(record, type as DefinedWorkItemType) as WorkItem<z.output<TFacts>>);
}

/**
 * The engine's reserved prefix for a session only the server's own runs may name. Without it,
 * anyone who worked an item's id out could hold it on another flow first, and the item would never
 * listen. Spelled here because this module takes nothing from the engine; a test sends the id
 * through the engine's routes, so the two can't drift.
 */
const INTERNAL_SESSION_PREFIX = "fsd-internal.";

/** The id of the session that listens for `item` as `userId`. */
export async function itemSessionId(principal: { userId: string; orgId: string }, item: WorkItemRef): Promise<string> {
  return `${INTERNAL_SESSION_PREFIX}work-item-${await sha256Hex(JSON.stringify([principal.userId, principal.orgId, item.type, item.key]), 20)}`;
}

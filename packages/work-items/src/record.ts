/**
 * The record: one per piece of work, in the org, at `work-items/<type>:<key>`. It outlives every
 * task and session that works on it.
 *
 * Only this package's functions write it: here opening and a look, and in `writes.ts` everything a
 * user, a model or the holder may change. Every rule is checked inside the write, against the
 * record it's about to change. A browser reads it through the flow's view, never directly, so its
 * stored shape is no promise.
 *
 * Every field but the first ones starts empty, so an item saved before a field existed is read and
 * written like any other: {@link recordOf} fills what it lacks.
 */
import { defineResourceCollection, type DeclaredResources } from "@flow-state-dev/core";
import { edgeListSchema, type Edge } from "@flow-state-dev/core/graph";
import { collectionAt, readCommitted, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, JsonValue, ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { sha256Hex } from "@flow-state-dev/workforce/internal";
import { z } from "zod";
import { readsSource, type DefinedWorkItemType } from "./type";

/** Which item: its type's name, and which one it is. */
export const workItemRefSchema = z.object({ type: z.string().min(1), key: z.string().min(1) });
/** {@link workItemRefSchema}'s type. */
export type WorkItemRef = z.infer<typeof workItemRefSchema>;

/** How urgent, the highest first. It means the same on every type. */
export const prioritySchema = z.enum(["P0", "P1", "P2", "P3"]);
/** The statuses an item stores. `done` and `cancelled` are read from its outcome and its cancel. */
export const openStatusSchema = z.enum(["proposed", "defined", "planned", "inProgress"]);
/** How one item touches another. */
export const linkSchema = z.enum(["parent", "blockedBy", "relates"]);
/** {@link linkSchema}'s type. */
export type WorkItemLinkName = z.infer<typeof linkSchema>;

const jsonSchema = z.custom<JsonValue>((value) => value !== undefined);
const lookFailedSchema = z.object({ why: z.string(), at: z.string() });
/** Who wrote something, as a user id, and when. */
const writtenSchema = z.object({ by: z.string(), at: z.string() });
const goalSchema = writtenSchema.extend({ text: z.string() });
const criteriaSchema = writtenSchema.extend({
  items: z.array(z.string()),
  /** `user`: a user wrote or confirmed this version. `orchestrator`: the item's orchestrator did, for the user in `by`. */
  from: z.enum(["user", "orchestrator"]).default("user"),
  /** Why an orchestrator changed the version before. */
  why: z.string().nullable().default(null),
});
/** New criteria that wait for the user's answer. */
const proposedCriteriaSchema = z.object({ items: z.array(z.string()), why: z.string() });
const planSchema = writtenSchema.extend({
  lines: z.array(z.string()),
  /** The lines a line waits for, when it waits for any. */
  after: z.record(z.array(z.string())).default({}),
});
/** What the finished work was found to be, criterion by criterion. */
const resultSchema = z.object({
  criterion: z.string(),
  verdict: z.enum(["met", "notYet", "cantBeMet"]),
  reason: z.string(),
  /** Whether it still counts. One that doesn't is from the last version a user wrote, and says where the work falls short of that. */
  counts: z.boolean(),
});
/** What was looked at last, so that nothing is looked at twice. */
const lookedSchema = z.object({
  /** The version of the criteria that was read for unclear ones. */
  criteria: z.number().int().default(0),
  /** The version of the goal the criteria were written or read again for. */
  goal: z.number().int().nullable().default(null),
  /** The goal above and this one, as they were when they were compared. */
  above: z.string().nullable().default(null),
  /** The finished work, as it was when it was judged. */
  work: z.string().nullable().default(null),
});
const noteSchema = z.object({ text: z.string(), at: z.string() });
/** What a question is about, when the flow asked it and so knows what each answer does. */
const aboutSchema = z.object({
  /**
   * `step`: this milestone can't go on by itself. `returned`: the finished work keeps being judged not finished. `lost`: a filed task is gone. `milestone`: this app no longer has the one it's at.
   * `worker`: one of its fields is missing, such as who does the work, and the answer is kept there. `unclear`: a criterion can be read in more than one way. `criteria`: new criteria need a yes. `cancelled`: a user cancelled one of its tasks.
   * `blocker`: what it waited on ended without giving it that.
   */
  why: z.enum(["step", "returned", "lost", "milestone", "worker", "unclear", "criteria", "cancelled", "blocker"]),
  milestone: z.string().nullable(),
  /** The line of the plan a lost or cancelled task was for, the criterion that's unclear, the field that's missing, or the id of what it waited on. */
  line: z.string().nullable(),
});
/** What the holder asks, under a number of its own, so an answer to an older one can be told. */
const questionSchema = z.object({ number: z.number().int(), text: z.string(), options: z.array(z.string()), at: z.string() });
/** What came of filing a hired worker's task for a line of the plan: where it is, why it was refused, or when it was sent while neither is known. Never how far it is: the task says that. */
const filingSchema = z.union([
  z.object({ task: z.string(), session: z.string(), /** The user who filed it: nobody else can read it. */ by: z.string() }),
  z.object({ refused: z.string(), /** The user said to go on without it. */ left: z.boolean().optional() }),
  z.object({ sent: z.string(), by: z.string() }),
]);
/** {@link filingSchema}'s type. */
export type Filing = z.infer<typeof filingSchema>;
/** What a judge last said. */
const judgedSchema = z.object({
  milestone: z.string(),
  verdict: z.string(),
  reason: z.string(),
  /** Whether what's missing is on its way, so the judge looks again before anything runs again. */
  waits: z.boolean().default(false),
  at: z.string(),
});
/** A goal somebody proposed. `replaces` is how many versions the goal had then, so a yes to it can't land on another. */
const proposedGoalSchema = goalSchema.extend({ why: z.string().nullable(), replaces: z.number().int().nonnegative() });
const cancelledSchema = writtenSchema.extend({ why: z.string().nullable() });
/** `by` is null when the item's own check changed it. */
const historyLineSchema = z.object({ by: z.string().nullable(), at: z.string(), what: z.string() });

const recordSchema = workItemRefSchema.extend({
  status: openStatusSchema,
  outcome: z.string().nullable(),
  cancelled: cancelledSchema.nullable(),
  /** Nobody, for work from outside that no one here has started. */
  forUser: z.string().nullable(),
  facts: jsonSchema,
  lookedAt: z.string().nullable(),
  lookFailed: lookFailedSchema.nullable(),
  /** How many looks have saved. A look saves only while this is what it was before it read. */
  saves: z.number().int().nonnegative(),

  title: z.string().nullable().default(null),
  /** The title that counts when a user names the item in chat: the one it was added with, or the last one a user wrote. */
  spokenTitle: z.string().nullable().default(null),
  /** Every version, the latest last. */
  goals: z.array(goalSchema).default([]),
  proposedGoal: proposedGoalSchema.nullable().default(null),
  /** Every version, the latest last. */
  criteria: z.array(criteriaSchema).default([]),
  proposedCriteria: proposedCriteriaSchema.nullable().default(null),
  /** Criteria an easier version was refused for, once each time. */
  refusedCriteria: z.array(z.string()).default([]),
  /** Criteria that can be read in more than one way, and still have to be asked about. */
  unclear: z.array(z.string()).default([]),
  looked: lookedSchema.default({}),
  results: z.array(resultSchema).default([]),
  priority: prioritySchema.nullable().default(null),
  /** What the type's own `fields` hold. */
  fields: z.record(jsonSchema).default({}),
  plan: planSchema.nullable().default(null),
  milestone: z.string().nullable().default(null),
  /** How many times each milestone has run. */
  rounds: z.record(z.number().int().nonnegative()).default({}),
  note: noteSchema.nullable().default(null),
  question: questionSchema.nullable().default(null),
  /** Null on a question its orchestrator's model asked. */
  about: aboutSchema.nullable().default(null),
  /** Rounds a user, or a milestone's own rule, added to what its type allows. */
  extraRounds: z.record(z.number().int().nonnegative()).default({}),
  /** Milestones it went on from without them being met, and what was still open. */
  movedOn: z.record(z.string()).default({}),
  /** Whether every milestone is behind it. */
  finished: z.boolean().default(false),
  /** How many times the finished work went back to the plan. */
  returns: z.number().int().nonnegative().default(0),
  judged: judgedSchema.nullable().default(null),
  /** By the line of the plan. */
  filed: z.record(filingSchema).default({}),
  /** How many questions there have been. */
  questions: z.number().int().nonnegative().default(0),
  /** The user whose run has it now. */
  holder: z.string().nullable().default(null),
  /** How many times it was started or taken over. A run's write names the number it started under. */
  starts: z.number().int().nonnegative().default(0),
  /** Whether somebody was running it when its source closed it, so it goes on by itself once its source opens it again. */
  goesOn: z.boolean().default(false),
  /** What people wanted changed, in their own words. */
  requests: z.array(goalSchema).default([]),
  /** Who added it: a user or their task, and the item whose orchestrator did, when one did. */
  added: writtenSchema.extend({ item: z.string().nullable(), task: z.string().nullable() }).nullable().default(null),
  edges: edgeListSchema.default([]),
  /** What changed, the latest last, as far back as {@link HISTORY_LINES}. */
  history: z.array(historyLineSchema).default([]),
});
/** One item as it's saved. */
export type WorkItemRecord = z.output<typeof recordSchema>;

/** How many lines of history an item keeps. Goals and criteria keep every version, beside these. */
const HISTORY_LINES = 200;
/** `record` with a line more of history. */
const withLine = (record: WorkItemRecord, line: z.output<typeof historyLineSchema>): WorkItemRecord => ({ ...record, history: [...record.history, line].slice(-HISTORY_LINES) });

/** One end of a link, as a reader gets it. */
const linkedSchema = workItemRefSchema.extend({ link: linkSchema, title: z.string().nullable(), status: z.string() });

/** What a reader gets of one item. */
export const workItemSchema = workItemRefSchema.extend({
  /** `done` once it has an outcome, and `cancelled` once someone cancelled it. */
  status: openStatusSchema.or(z.enum(["done", "cancelled"])),
  /** One of its type's outcomes, or null while it's open. */
  outcome: z.string().nullable(),
  /** The user it's for, whose access it listens with. Null for work from outside that no one here has started. */
  forUser: z.string().nullable(),
  /** What its source last said, in its type's shape. Null before the first look that worked, for a type with no source, or when this app can't read what was saved. */
  facts: z.unknown(),
  /** When its source last answered, as an ISO timestamp. */
  lookedAt: z.string().nullable(),
  /** Why the last look couldn't read the source, and when. Null once one works. */
  lookFailed: lookFailedSchema.nullable(),
  title: z.string().nullable(),
  /** What should be true at the end. `by` and `at` are null when it's its type's default. `version` counts up with each new one. */
  goal: z.object({ text: z.string(), by: z.string().nullable(), at: z.string().nullable(), version: z.number().int() }).nullable(),
  /** A goal that waits for the yes of the user the item is for. */
  proposedGoal: proposedGoalSchema.nullable(),
  /** How anyone can tell it's finished, and which version this is. */
  criteria: criteriaSchema.extend({ version: z.number().int() }).nullable(),
  /** New criteria its orchestrator wrote, while the question about them waits. The ones above count until then. */
  proposedCriteria: proposedCriteriaSchema.nullable(),
  /** What the finished work was last found to be, criterion by criterion. Empty until it's judged. */
  results: z.array(resultSchema),
  priority: prioritySchema.nullable(),
  /** The type's own fields. */
  fields: z.record(z.unknown()),
  plan: planSchema.nullable(),
  milestone: z.string().nullable(),
  rounds: z.record(z.number().int()),
  /** Milestones it went on from without them being met, and what was still open. */
  movedOn: z.record(z.string()),
  /** What a judge last said, and of which milestone. */
  judged: judgedSchema.nullable(),
  /** What came of filing a task for a line of the plan: where it is, why it was refused, or when it was sent while neither is known. */
  filed: z.record(filingSchema),
  note: noteSchema.nullable(),
  /** `ownWords`: an answer may also be something else than its options. */
  question: questionSchema.extend({ ownWords: z.boolean() }).nullable(),
  /** The user whose run has it now, or null. */
  holder: z.string().nullable(),
  /** How many times it was started or taken over. */
  starts: z.number().int(),
  cancelled: cancelledSchema.nullable(),
  /** What people wanted changed, in their own words. */
  requests: z.array(goalSchema),
  /** What it names: its parent, what blocks it, and what it relates to. */
  links: z.array(linkedSchema),
  /** What names it. A `parent` here is an item under this one, and a `blockedBy` one that waits on it. */
  linkedFrom: z.array(linkedSchema),
  /** Whether something that blocks it is still open. */
  blocked: z.boolean(),
  /** What changed, the latest last. */
  history: z.array(historyLineSchema),
});
/** One item, as a reader gets it. */
export type WorkItem<TFacts = unknown> = Omit<z.infer<typeof workItemSchema>, "facts"> & { facts: TFacts | null };

const WORK_ITEMS = "workItems";

/** An edge that still counts. */
const active = (edge: Edge): boolean => edge.validUntil === null;

/** Whether the record has neither an outcome nor a cancel. */
export const isOpen = (record: Pick<WorkItemRecord, "outcome" | "cancelled">): boolean => record.outcome === null && record.cancelled === null;

/** Where a list shows an item: closed, observed (open, and for nobody), or open for somebody. */
type Shelf = "open" | "observed" | "closed";

/** What a block that opens or reads an item declares as its `resources`. Read and write through this package's functions, never the collection. */
export const workItemResources: DeclaredResources = {
  [WORK_ITEMS]: defineResourceCollection({
    pattern: "work-items/*",
    scope: "org",
    flowIsolation: false,
    prefetchMode: "lazy",
    stateSchema: recordSchema,
    // An item saved before a field existed reaches these without it.
    indexes: {
      linksTo: (_key: string, state: Partial<WorkItemRecord>) => (state.edges ?? []).filter(active).map((edge) => edge.to),
      open: (_key: string, state: Partial<WorkItemRecord>) => state.outcome === null && state.cancelled === null,
      shelf: (_key: string, state: Partial<WorkItemRecord>): Shelf => (state.outcome !== null || state.cancelled !== null ? "closed" : state.forUser === null ? "observed" : "open"),
    } as never,
  }),
};

/** An item's id: its key encoded, since keys hold `/` and `#`. Links name an item by it. */
export const itemId = ({ type, key }: WorkItemRef): string => `${type}:${encodeURIComponent(key)}`;

/** The item an id names. */
export function refOfId(id: string): WorkItemRef {
  const colon = id.indexOf(":");
  return { type: id.slice(0, colon), key: decodeURIComponent(id.slice(colon + 1)) };
}

const recordsOf = (ctx: BlockContext): ResourceCollectionRef<WorkItemRecord> =>
  collectionAt(ctx, WORK_ITEMS, () => "This block reads work items: declare `resources: workItemResources` on it.");

/** The record, with what it lacks filled in: one saved before a field existed reads as if that field were empty. */
const recordOf = (state: unknown): WorkItemRecord => recordSchema.parse(state);

/** The running user and org: from the verified principal, never from a call's input. */
export function principalOf(ctx: BlockContext): { userId: string; orgId: string } {
  const { userId, orgId } = ctx.session.identity;
  if (userId === undefined || orgId === undefined) throw new Error("a work item needs a user in an organization");
  return { userId, orgId };
}

/** What an item starts as. */
export const newRecord = (item: WorkItemRef, over: Partial<WorkItemRecord>): WorkItemRecord =>
  recordSchema.parse({ ...item, status: "proposed", outcome: null, cancelled: null, forUser: null, facts: null, lookedAt: null, lookFailed: null, saves: 0, ...over });

/**
 * Make the record of work that's already under way at its source, for `forUser` or for nobody, or find the one
 * that's there. When two callers race, one record is made and both get it. One that was for nobody becomes `forUser`'s.
 */
export async function makeOrFind(ctx: BlockContext, item: WorkItemRef, forUser: string | null, task: string | null): Promise<WorkItemRecord> {
  const { userId: by } = principalOf(ctx);
  const added = { by, at: new Date().toISOString(), item: null, task };
  const ref = await recordsOf(ctx).getOrCreate(itemId(item), newRecord(item, { status: "inProgress", forUser, added }));
  const found = recordOf(ref.state);
  if (forUser === null || found.forUser !== null) return found;
  const written = await writeRecord(ctx, item, by, (record) => (record.forUser === null ? { next: { ...record, forUser }, what: `is for ${forUser}` } : null));
  return "record" in written ? written.record : found;
}

/** Save a new item. @throws when one with its key is there. */
export async function createRecord(ctx: BlockContext, record: WorkItemRecord): Promise<void> {
  await recordsOf(ctx).create(itemId(record), record);
}

/** The record as this request reads it, or undefined when there's none. All a view may do: it writes nothing. */
export async function savedRecord(ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord | undefined> {
  const ref = await recordsOf(ctx).getOptional(itemId(item));
  return ref === undefined ? undefined : recordOf(ref.state);
}

/** The record as it's committed now, not as this request first read it, or undefined when there's none. */
export async function committedRecord(ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord | undefined> {
  const ref = await recordsOf(ctx).getOptional(itemId(item));
  return ref === undefined ? undefined : readCommitted(ref, recordOf);
}

/** Every item under an index. */
const foundBy = async (ctx: BlockContext, index: string, value: string | boolean): Promise<WorkItemRecord[]> =>
  (await recordsOf(ctx).findBy(index, value)).map((ref) => recordOf(ref.state));

/** Every item that's neither done nor cancelled. */
export const openRecords = (ctx: BlockContext): Promise<WorkItemRecord[]> => foundBy(ctx, "open", true);

/** Every item that's done or cancelled. */
export const closedRecords = (ctx: BlockContext): Promise<WorkItemRecord[]> => foundBy(ctx, "open", false);

/** Every open item that's for somebody. */
export const openRecordsForSomebody = (ctx: BlockContext): Promise<WorkItemRecord[]> => foundBy(ctx, "shelf", "open" satisfies Shelf);

/** The first `limit` of the others, in the order they're stored, and whether there are more. */
export async function firstRecords(ctx: BlockContext, shelf: Exclude<Shelf, "open">, limit: number): Promise<{ records: WorkItemRecord[]; more: boolean }> {
  const records: WorkItemRecord[] = [];
  // A page can come back short while more remain.
  for (let after: string | undefined; records.length <= limit; ) {
    const page = await recordsOf(ctx).findPage("shelf", shelf, { limit: limit + 1 - records.length, ...(after === undefined ? {} : { after }) });
    records.push(...page.entries.map((ref) => recordOf(ref.state)));
    if (page.next === undefined) break;
    after = page.next;
  }
  return { records: records.slice(0, limit), more: records.length > limit };
}

/** The items directly under one. */
export const itemsUnder = async (ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord[]> => (await foundBy(ctx, "linksTo", itemId(item))).filter((other) => parentOf(other) === itemId(item));

/** The items that wait on one. */
export const itemsWaitingOn = async (ctx: BlockContext, item: WorkItemRef): Promise<WorkItemRecord[]> =>
  (await foundBy(ctx, "linksTo", itemId(item))).filter((other) => linksOf(other).some(({ link, to }) => link === "blockedBy" && to === itemId(item)));

/** What an item waits on, as each is now. One that's gone isn't waited on. */
export const blockersOf = async (ctx: BlockContext, record: WorkItemRecord): Promise<WorkItemRecord[]> =>
  (await Promise.all(linksOf(record).flatMap(({ link, to }) => (link === "blockedBy" ? [committedRecord(ctx, refOfId(to))] : [])))).filter((other) => other !== undefined);

/** A change inside a write: the next record and a line for its history, null for nothing to change, or why it's refused. */
export type Change = { readonly next: WorkItemRecord; readonly what: string } | { readonly refused: string } | null;

/** What a write came to. */
export type Written = { readonly record: WorkItemRecord } | { readonly refused: string };

/**
 * The one way a saved item changes, beside a look. `change` sees the record as it is when the write
 * commits, and runs again when another write got there first, so a rule it checks holds.
 */
export async function writeRecord(ctx: BlockContext, item: WorkItemRef, by: string, change: (record: WorkItemRecord, at: string) => Change): Promise<Written> {
  const ref = await recordsOf(ctx).getOptional(itemId(item));
  if (ref === undefined) return { refused: `There's no ${item.type} "${item.key}".` };
  const at = new Date().toISOString();
  const written = await updateStateWith<WorkItemRecord, Written>(ref, (state) => {
    const record = recordOf(state);
    const changed = change(record, at);
    if (changed === null) return { state, result: { record } };
    if ("refused" in changed) return { state, result: changed };
    const next = withLine(changed.next, { by, at, what: changed.what });
    return { state: next, result: { record: next } };
  });
  return written ?? { refused: "It couldn't be saved just now." };
}

/** What a look came to: what the source said, or why it couldn't be read. */
export type LookResult = { readonly facts: JsonValue; readonly outcome: string | null } | { readonly failed: string };

/** What an item drops as it closes: its holder, so a run left over is refused at once, and a question nobody has to answer now. */
export const LET_GO = { holder: null, question: null, about: null, proposedCriteria: null, goesOn: false } as const;
/** What starts over when a user changes what the work is for: every count, and what was moved on from, so the change is looked at like the first of it. */
export const ROUNDS_AGAIN = { rounds: {}, extraRounds: {}, movedOn: {}, returns: 0 } as const;
/** What an item that opens again starts over with. Its history stays. */
export const OPEN_AGAIN = { ...ROUNDS_AGAIN, outcome: null, cancelled: null, milestone: null, finished: false, judged: null } as const;

/**
 * Save a look, unless a newer one has saved since it began: `saves` is the count it noted then.
 * Facts and outcome go in together. A failure keeps the facts, their time and the outcome. It isn't
 * counted either: it has no facts, so it must never send away a look that read some, such as a merge.
 *
 * The source decides the outcome of a type that reads one, so there "not yet" opens a closed item
 * again. With no source (`hasSource` false), "not yet" leaves an outcome a user gave it.
 *
 * @returns Whether it was saved, and whether that closed the item or opened it again.
 */
export async function saveLook(ctx: BlockContext, item: WorkItemRef, saves: number, look: LookResult, hasSource: boolean): Promise<{ saved: boolean; turned: boolean }> {
  const ref: ResourceRef<WorkItemRecord> = await recordsOf(ctx).get(itemId(item));
  const at = new Date().toISOString();
  const saved = await updateStateWith(ref, (state) => {
    if (state.saves !== saves) return { state, result: { saved: false, turned: false } };
    if ("failed" in look) return { state: { ...state, lookFailed: { why: look.failed, at } }, result: { saved: true, turned: false } };
    const record = recordOf(state);
    const outcome = look.outcome ?? (hasSource ? null : record.outcome);
    const looked = { ...record, facts: look.facts, outcome, lookedAt: at, lookFailed: null, saves: saves + 1 };
    if (outcome === record.outcome) return { state: looked, result: { saved: true, turned: false } };
    const turned = outcome === null ? { ...looked, ...OPEN_AGAIN, cancelled: record.cancelled } : { ...looked, ...LET_GO, goesOn: record.holder !== null };
    return { state: withLine(turned, { by: null, at, what: outcome === null ? "opened again" : `closed: ${outcome}` }), result: { saved: true, turned: true } };
  });
  return saved ?? { saved: false, turned: false };
}

/** An item's status: an outcome says done, whatever else it says, since that's what its check found. */
export const statusOf = (record: WorkItemRecord): WorkItem["status"] => (record.outcome !== null ? "done" : record.cancelled !== null ? "cancelled" : record.status);

/** The item's links that count, out of its own record. */
export const linksOf = (record: WorkItemRecord): { link: WorkItemLinkName; to: string }[] =>
  record.edges.filter(active).flatMap((edge) => {
    const link = linkSchema.safeParse(edge.type);
    return link.success ? [{ link: link.data, to: edge.to }] : [];
  });

/** The id of the item above, or null. */
export const parentOf = (record: WorkItemRecord): string | null => linksOf(record).find(({ link }) => link === "parent")?.to ?? null;

/** What an item is called: its own title, or else the one its source gives. */
export function titleOf({ title, facts }: WorkItemRecord): string | null {
  const given = (facts as { title?: unknown } | null)?.title;
  return title ?? (typeof given === "string" ? given : null);
}

/** An item's facts in today's shape, or null when they can't be read in it: the next look fills them. */
export function factsOf(record: WorkItemRecord, type: DefinedWorkItemType | undefined): unknown {
  const facts = record.facts === null || type === undefined || !readsSource(type) ? undefined : type.facts.safeParse(record.facts);
  return facts?.success === true ? facts.data : null;
}

/** What a reader gets of `record`. `type` is undefined when this app no longer has it. */
export async function itemOf(ctx: BlockContext, record: WorkItemRecord, type: DefinedWorkItemType | undefined): Promise<WorkItem> {
  const end = (link: WorkItemLinkName, other: WorkItemRecord) => ({ link, type: other.type, key: other.key, title: titleOf(other), status: statusOf(other) });
  // A target that's gone is skipped.
  const links = (
    await Promise.all(
      linksOf(record).map(async ({ link, to }) => {
        const other = await savedRecord(ctx, refOfId(to));
        return other === undefined ? [] : [{ ...end(link, other), open: isOpen(other) }];
      }),
    )
  ).flat();
  const id = itemId(record);
  const linkedFrom = (await foundBy(ctx, "linksTo", id)).flatMap((other) => linksOf(other).flatMap(({ link, to }) => (to === id ? [end(link, other)] : [])));
  const [own, criteria] = [record.goals.at(-1), record.criteria.at(-1)];
  // With none of its own, it's for what the item above it is for.
  const above = parentOf(record);
  const inherited = own !== undefined || above === null ? undefined : (await savedRecord(ctx, refOfId(above)))?.goals.at(-1);
  return {
    type: record.type,
    key: record.key,
    status: statusOf(record),
    outcome: record.outcome,
    forUser: record.forUser,
    facts: factsOf(record, type),
    lookedAt: record.lookedAt,
    lookFailed: record.lookFailed,
    title: record.title,
    goal: own !== undefined ? { ...own, version: record.goals.length } : inherited !== undefined ? { ...inherited, version: 0 } : type?.goal === undefined ? null : { text: type.goal, by: null, at: null, version: 0 },
    proposedGoal: record.proposedGoal,
    criteria: criteria === undefined ? null : { ...criteria, version: record.criteria.length },
    proposedCriteria: record.proposedCriteria,
    results: record.results,
    priority: record.priority,
    fields: record.fields,
    plan: record.plan,
    milestone: record.milestone,
    rounds: record.rounds,
    movedOn: record.movedOn,
    judged: record.judged,
    filed: record.filed,
    note: record.note,
    question: record.question === null ? null : { ...record.question, ownWords: record.about === null || record.about.why === "unclear" },
    holder: record.holder,
    starts: record.starts,
    cancelled: record.cancelled,
    requests: record.requests,
    links: links.map(({ open: _open, ...link }) => link),
    linkedFrom,
    blocked: links.some((link) => link.link === "blockedBy" && link.open),
    history: record.history,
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
  return record === undefined ? null : ((await itemOf(ctx, record, type as DefinedWorkItemType)) as WorkItem<z.output<TFacts>>);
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

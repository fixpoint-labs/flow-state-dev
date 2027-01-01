/**
 * What may change on an item, and who may change it. The tools, the flow's actions and a run that
 * holds an item all write through here. Each rule is checked inside the write, on the record it's
 * about to change, and a refusal is a sentence for whoever asked.
 */
import { createResourceEdgeApi } from "@flow-state-dev/core/graph";
import type { BlockContext, JsonValue } from "@flow-state-dev/core/types";
import { z } from "zod";
import { namesItem } from "./named";
import {
  createRecord,
  isOpen,
  itemId,
  LET_GO,
  linksOf,
  newRecord,
  OPEN_AGAIN,
  parentOf,
  principalOf,
  refOfId,
  ROUNDS_AGAIN,
  savedRecord,
  writeRecord,
  type Change,
  type WorkItemLinkName,
  type WorkItemRecord,
  type WorkItemRef,
  type Written,
} from "./record";
import { readsSource, type DefinedWorkItemType } from "./type";
import { OPEN_ENTRY, tellItem, WAKE_ENTRY } from "./wake";

/** The types an app has, by name. */
export type WorkItemTypes = Readonly<Record<string, DefinedWorkItemType>>;

/** The type an item is of, or undefined when this app doesn't have it. */
export const typeNamed = (types: WorkItemTypes, name: string): DefinedWorkItemType | undefined => (Object.hasOwn(types, name) ? types[name] : undefined);

/** Who writes: a user, by their own hand, or a model that works for them. */
export type Writer =
  | { readonly user: true }
  | {
      readonly user: false;
      /** The one item it may change, with the ones directly under it. Left out: every item. */
      readonly own?: WorkItemRef;
      /** Whom it asks about any other item. */
      readonly elsewhere?: string;
    };

/** Save a change, then tell the item's orchestrator, unless it's the one that made it: that one reads the item again by itself. */
async function change(ctx: BlockContext, writer: Writer, item: WorkItemRef, by: string, next: Parameters<typeof writeRecord>[3], entry: string = WAKE_ENTRY): Promise<Written> {
  const written = await writeRecord(ctx, item, by, next);
  if (!("refused" in written) && limitOf(writer) !== itemId(item)) await tellItem(ctx, written.record, entry);
  return written;
}

const refuse = (refused: string) => ({ refused });
const calls = ({ type, key }: WorkItemRef): string => `${type} "${key}"`;
const closed = (record: WorkItemRecord): string => (record.outcome !== null ? `It's already ${record.outcome}.` : "It's cancelled. Open it again first.");

const limitOf = (writer: Writer): string | null => (!writer.user && writer.own !== undefined ? itemId(writer.own) : null);
const outside = (writer: Writer): { refused: string } =>
  refuse(`That item isn't yours to change. Ask the orchestrator of the item above it${!writer.user && writer.elsewhere !== undefined ? `, or ${writer.elsewhere}` : ""}.`);
/** Whether `writer` may change `record` at all: with a limit, only its own item and the ones directly under it. */
const reaches = (writer: Writer, record: WorkItemRecord): boolean => {
  const own = limitOf(writer);
  return own === null || itemId(record) === own || parentOf(record) === own;
};

/** The type's own fields, checked whole, or why they don't fit it. */
function checkedFields(type: DefinedWorkItemType, fields: Readonly<Record<string, unknown>>): { fields: Record<string, JsonValue> } | { refused: string } {
  const read = z.object(type.fields ?? {}).strict().safeParse(fields);
  if (read.success) return { fields: read.data as Record<string, JsonValue> };
  return refuse(`The fields don't fit a ${type.name}: ${read.error.issues.map(({ path, message }) => (path.length === 0 ? message : `${path.join(".")}: ${message}`)).join("; ")}.`);
}

/** What adding an item takes. */
export interface NewWorkItem {
  readonly type: string;
  readonly title: string;
  readonly goal?: string;
  readonly criteria?: readonly string[];
  readonly priority?: WorkItemRecord["priority"];
  readonly fields?: Readonly<Record<string, unknown>>;
  readonly parent?: WorkItemRef;
}

/** No letter that makes a word with the others, and none that looks like another. */
const KEY_LETTERS = "bcdfghjkmnpqrstvwxz23456789";
/** A key of an item's own, for work that has none at a source. */
const madeUpKey = (): string => Array.from(crypto.getRandomValues(new Uint8Array(10)), (byte) => KEY_LETTERS[byte % KEY_LETTERS.length]).join("");

/** Whether an item of `type` may sit under `parent`, or why not. */
function fitsUnder(type: DefinedWorkItemType | undefined, parent: WorkItemRef): { refused: string } | null {
  if (type?.parents === undefined || type.parents.includes(parent.type)) return null;
  return refuse(`A ${type.name} goes under ${type.parents.length === 0 ? "nothing" : type.parents.join(" or ")}, not under a ${parent.type}.`);
}

/** Add an item nobody has started. It's for whoever adds it, and proposed until someone agrees to it. */
export async function addItem(ctx: BlockContext, types: WorkItemTypes, writer: Writer, input: NewWorkItem): Promise<Written> {
  const type = typeNamed(types, input.type);
  if (type === undefined) return refuse(`This app has no work item type "${input.type}".`);
  if (readsSource(type)) return refuse(`A ${type.name} isn't added by hand. Its item is made when the work is there.`);
  const own = limitOf(writer);
  const parent = input.parent === undefined ? own : itemId(input.parent);
  if (own !== null && parent !== own) return outside(writer);
  const checked = checkedFields(type, input.fields ?? {});
  if ("refused" in checked) return checked;
  const edges = [];
  const { userId: by } = principalOf(ctx);
  const at = new Date().toISOString();
  const item = { type: type.name, key: madeUpKey() };
  if (parent !== null) {
    const above = refOfId(parent);
    const unfit = fitsUnder(type, above);
    if (unfit !== null) return unfit;
    if ((await savedRecord(ctx, above)) === undefined) return refuse(`There's no ${calls(above)} to put it under.`);
    edges.push({ id: crypto.randomUUID(), from: itemId(item), to: parent, type: "parent", createdAt: at });
  }
  const record = newRecord(item, {
    forUser: by,
    title: input.title,
    spokenTitle: input.title,
    goals: input.goal === undefined ? [] : [{ text: input.goal, by, at }],
    criteria: input.criteria === undefined ? [] : [{ items: [...input.criteria], by, at }],
    priority: input.priority ?? null,
    fields: checked.fields,
    added: { by, at, item: own, task: null },
    edges: edges as never,
    history: [{ by, at, what: "added" }],
  });
  await createRecord(ctx, record);
  return { record };
}

/** One change to what an item says. Exactly one of these, so a refusal is about it. */
export interface WorkItemEdit {
  readonly title?: string;
  readonly goal?: string;
  /** Why the goal should change, for whoever says yes to it. */
  readonly why?: string;
  readonly criteria?: readonly string[];
  readonly priority?: WorkItemRecord["priority"];
  /** Only the fields that change. */
  readonly fields?: Readonly<Record<string, unknown>>;
  /** What somebody wants changed, in their own words. */
  readonly request?: string;
}

/** A change somebody asks for. */
const requested = (record: WorkItemRecord, text: string, by: string, at: string): WorkItemRecord => ({ ...record, requests: [...record.requests, { text, by, at }], ...ROUNDS_AGAIN });

/**
 * Change what an item says. A goal from anyone but the user the item is for, and from any model,
 * is only proposed. `said` is the message the user typed this turn: a model's `request` has to be in it.
 */
export async function editItem(ctx: BlockContext, types: WorkItemTypes, writer: Writer, item: WorkItemRef, edit: WorkItemEdit, said?: string): Promise<Written> {
  const { userId: by } = principalOf(ctx);
  const type = typeNamed(types, item.type);
  return change(ctx, writer, item, by, (record, at): Change => {
    if (!reaches(writer, record)) return outside(writer);
    const theirs = record.forUser === by;
    if (edit.title !== undefined) {
      return { next: { ...record, title: edit.title, ...(writer.user ? { spokenTitle: edit.title } : {}) }, what: `title: ${edit.title}` };
    }
    if (edit.priority !== undefined) return { next: { ...record, priority: edit.priority }, what: `priority: ${edit.priority ?? "none"}` };
    if (edit.fields !== undefined) {
      if (type === undefined) return refuse(`This app has no work item type "${item.type}".`);
      const checked = checkedFields(type, { ...record.fields, ...edit.fields });
      if ("refused" in checked) return checked;
      return { next: { ...record, fields: checked.fields }, what: `changed ${Object.keys(edit.fields).join(", ")}` };
    }
    if (edit.goal !== undefined) {
      if (record.forUser === null) return refuse("It's for nobody yet. Whoever starts it writes its goal.");
      const goal = { text: edit.goal, by, at };
      if (writer.user && theirs) return { next: { ...record, goals: [...record.goals, goal], proposedGoal: null, ...ROUNDS_AGAIN }, what: "wrote the goal" };
      return { next: { ...record, proposedGoal: { ...goal, why: edit.why ?? null, replaces: record.goals.length } }, what: "proposed a goal" };
    }
    if (edit.criteria !== undefined) {
      if (record.forUser === null) return refuse("It's for nobody yet. Whoever starts it writes its criteria.");
      if (!writer.user || !theirs) return refuse(`Only ${record.forUser} can change its criteria. Ask them to.`);
      return { next: { ...record, criteria: [...record.criteria, { items: [...edit.criteria], by, at }] }, what: "wrote the criteria" };
    }
    if (edit.request !== undefined) {
      if (!writer.user && (said === undefined || !plain(said).includes(plain(edit.request)))) {
        return refuse("A request goes on an item only in the user's own words, on a turn their message started. Quote what they typed.");
      }
      return { next: requested(record, edit.request, by, at), what: "asked for a change" };
    }
    return refuse("Say what to change.");
  });
}
const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, " ").trim();

/** What can be done to an item as a whole. */
export const pressSchema = z.enum(["agree", "start", "takeOver", "stop", "cancel", "reopen"]);
/** {@link pressSchema}'s type. */
export type Press = z.infer<typeof pressSchema>;

/** The goal and the criteria somebody was shown, as the versions they read. */
export const seenSchema = z.object({ goal: z.number().int(), criteria: z.number().int() });

export interface PressOptions {
  readonly why?: string;
  readonly seen?: z.infer<typeof seenSchema>;
  /** The message that asked for it, on a model's write that needs the user's own word. It has to name the item as it is when it's written. */
  readonly said?: string;
}

/** Whether a model with a limit may press this by itself: what it proposed and nobody started, and what somebody agreed to under its own. */
const mayPressAlone = (writer: Writer, record: WorkItemRecord, press: Press): boolean => {
  const own = limitOf(writer);
  if (press === "agree") return own === null || parentOf(record) === own;
  if (own === null || parentOf(record) !== own) return false;
  return press === "cancel" ? record.added?.item === own && record.starts === 0 : press === "start" && record.status !== "proposed";
};
/** What pressing needs when a model may not do it by itself. */
export const NEEDS_THEIR_WORD = "Only the user can do that: in their own message, or with the button.";

/** Agree to an item, start it, take it over, stop, cancel it or open it again. */
export async function pressItem(ctx: BlockContext, types: WorkItemTypes, writer: Writer, item: WorkItemRef, press: Press, options: PressOptions = {}): Promise<Written> {
  const { userId: by } = principalOf(ctx);
  const type = typeNamed(types, item.type);
  return change(ctx, writer, item, by, (record, at): Change => {
    if (!reaches(writer, record)) return outside(writer);
    if (!writer.user && !mayPressAlone(writer, record, press) && !(options.said !== undefined && namesItem(options.said, record))) return refuse(NEEDS_THEIR_WORD);
    if (press === "reopen") {
      if (isOpen(record)) return refuse("It's open.");
      if (record.outcome !== null && type !== undefined && readsSource(type)) return refuse(`It's ${record.outcome}, and only its source can open it again.`);
      return { next: { ...record, ...OPEN_AGAIN }, what: "opened it again" };
    }
    if (!isOpen(record)) return refuse(closed(record));
    if (press === "cancel") return { next: { ...record, ...LET_GO, cancelled: { by, at, why: options.why ?? null } }, what: "cancelled it" };
    if (press === "stop") {
      if (record.holder !== by) return refuse(record.holder === null ? "Nobody has it." : `${record.holder} has it, and only they can stop it. You can take it over.`);
      return { next: { ...record, holder: null }, what: "stopped" };
    }
    // Pressed twice, it's still one run. Whoever pressed it wakes the run again.
    if (record.holder === by && press !== "agree") return null;
    if (record.goals.length === 0 && type?.goal === undefined) return refuse("It has no goal yet. Write one first.");
    if (press === "agree") {
      if (record.status !== "proposed") return refuse("It's already agreed.");
      return { next: { ...record, status: "defined" }, what: "agreed to it" };
    }
    if (record.holder !== null && press === "start") return refuse(`${record.holder} has it. You can take it over.`);
    // Their words go into work that runs as whoever starts it, so they're read first.
    if (record.forUser !== null && record.forUser !== by && (options.seen?.goal !== record.goals.length || options.seen.criteria !== record.criteria.length)) {
      return refuse(`It's for ${record.forUser}. Read its goal and criteria as they are now first: starting it makes them yours.`);
    }
    const status = record.status === "proposed" ? "defined" : record.status === "planned" ? "inProgress" : record.status;
    return { next: { ...record, ...withoutRefusals(record), status, holder: by, forUser: by, starts: record.starts + 1 }, what: record.holder === null ? "started it" : `took it over from ${record.holder}` };
  }, press === "start" || press === "takeOver" ? OPEN_ENTRY : WAKE_ENTRY);
}

/** Say how an item ended, as a user, where no source decides that. */
export async function closeItem(ctx: BlockContext, types: WorkItemTypes, item: WorkItemRef, outcome: string): Promise<Written> {
  const type = typeNamed(types, item.type);
  if (type === undefined) return refuse(`This app has no work item type "${item.type}".`);
  if (readsSource(type)) return refuse("Only its source says when it's done. You can cancel it.");
  if (!type.outcomes.includes(outcome)) return refuse(`A ${type.name} ends as ${type.outcomes.join(" or ")}.`);
  return change(ctx, { user: true }, item, principalOf(ctx).userId, (record): Change =>
    isOpen(record) ? { next: { ...record, ...LET_GO, outcome }, what: `closed: ${outcome}` } : refuse(closed(record)));
}

/** A refused line may be filed again once the plan changes or somebody starts the item again. */
export const withoutRefusals = (record: WorkItemRecord): Pick<WorkItemRecord, "filed"> => ({ filed: Object.fromEntries(Object.entries(record.filed).filter(([, filing]) => "task" in filing)) });

/**
 * A write from a run that holds an item. `start` is the number the item had when the run started
 * it: after a stop, a cancel or a takeover it's another one or nobody's, so a run that's left over
 * writes nothing.
 */
export function writeAsHolder(ctx: BlockContext, item: WorkItemRef, start: number, change: (record: WorkItemRecord, at: string) => Change): Promise<Written> {
  const { userId: by } = principalOf(ctx);
  return writeRecord(ctx, item, by, (record, at): Change => {
    if (!isOpen(record)) return refuse(closed(record));
    if (record.holder !== by || record.starts !== start) return refuse("This run doesn't have the item any more, so nothing was saved. Stop here.");
    return change(record, at);
  });
}

/** What a remote run that holds an item writes as it goes. Each part left out stays. */
export interface WorkItemProgress {
  readonly status?: Exclude<WorkItemRecord["status"], "proposed">;
  readonly plan?: readonly string[];
  /** One of its type's. */
  readonly milestone?: string;
  /** How many times the milestone it's at has run. */
  readonly rounds?: number;
  readonly note?: string;
  /** A question for the user it's for, or null to take it back. */
  readonly question?: { readonly text: string; readonly options: readonly string[] } | null;
}

/** The fields of a new question. `about` is null when a model asked it. */
export const withQuestion = (record: WorkItemRecord, text: string, options: readonly string[], at: string, about: WorkItemRecord["about"] = null): WorkItemRecord => ({
  ...record,
  questions: record.questions + 1,
  question: { number: record.questions + 1, text, options: [...options], at },
  about,
});

/** Save a run's progress. */
export async function saveProgress(ctx: BlockContext, types: WorkItemTypes, item: WorkItemRef, start: number, progress: WorkItemProgress): Promise<Written> {
  const { userId: by } = principalOf(ctx);
  return writeAsHolder(ctx, item, start, (record, at): Change => {
    const plan = progress.plan === undefined ? record.plan : { lines: [...progress.plan], by, at };
    const status = progress.status ?? record.status;
    if (status === "planned" && plan === null) return refuse("It has no plan yet.");
    const milestones = typeNamed(types, item.type)?.milestones ?? {};
    const milestone = progress.milestone ?? record.milestone;
    if (progress.milestone !== undefined && !Object.hasOwn(milestones, progress.milestone)) {
      return refuse(`A ${item.type} has no milestone "${progress.milestone}". ${Object.keys(milestones).length === 0 ? "It has none." : `It has ${Object.keys(milestones).join(", ")}.`}`);
    }
    if (progress.rounds !== undefined && milestone === null) return refuse("It's at no milestone yet, so there are no rounds to count.");
    const kept: WorkItemRecord = {
      ...record,
      ...(progress.plan === undefined ? {} : withoutRefusals(record)),
      status,
      plan,
      milestone,
      rounds: progress.rounds === undefined ? record.rounds : { ...record.rounds, [milestone!]: progress.rounds },
      note: progress.note === undefined ? record.note : { text: progress.note, at },
    };
    const next = progress.question === undefined ? kept : progress.question === null ? { ...kept, question: null, about: null } : withQuestion(kept, progress.question.text, progress.question.options, at);
    const what = [
      next.status === record.status ? "" : next.status,
      progress.plan === undefined ? "" : "wrote the plan",
      next.milestone === record.milestone ? "" : `milestone: ${next.milestone ?? "none"}`,
      progress.question == null ? "" : "has a question",
      progress.note === undefined ? "" : progress.note,
    ].filter((part) => part !== "");
    return { next, what: what.join("; ") || "went on" };
  });
}

/**
 * Whether `to` leads back to `from` by links called `link`. Stops at an item it has seen, since two
 * writes at the same moment can still close a loop.
 */
async function leadsBack(ctx: BlockContext, link: WorkItemLinkName, from: string, to: string): Promise<boolean> {
  const seen = new Set<string>();
  const next = [to];
  for (let id = next.pop(); id !== undefined; id = next.pop()) {
    if (id === from) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    const record = await savedRecord(ctx, refOfId(id));
    if (record !== undefined) next.push(...linksOf(record).flatMap((each) => (each.link === link ? [each.to] : [])));
  }
  return false;
}

/** Link `item` to another, or take the link away. An item has one parent, so a new one takes the old one's place. */
export async function linkItem(
  ctx: BlockContext,
  types: WorkItemTypes,
  writer: Writer,
  item: WorkItemRef,
  link: WorkItemLinkName,
  target: WorkItemRef,
  remove = false,
): Promise<Written> {
  const [from, to, own] = [itemId(item), itemId(target), limitOf(writer)];
  const { userId: by } = principalOf(ctx);
  const say = (verb: string) => `${verb} ${link}: ${calls(target)}`;
  if (remove) {
    return change(ctx, writer, item, by, (record, at): Change => {
      if (!reaches(writer, record)) return outside(writer);
      const edges = record.edges.map((edge) => (edge.validUntil === null && edge.type === link && edge.to === to ? { ...edge, validUntil: at } : edge));
      return edges.every((edge, n) => edge === record.edges[n]) ? null : { next: { ...record, edges }, what: say("unlinked") };
    });
  }
  if (from === to) return refuse("An item can't link to itself.");
  const other = await savedRecord(ctx, target);
  if (other === undefined) return refuse(`There's no ${calls(target)}.`);
  const unfit = link === "parent" ? fitsUnder(typeNamed(types, item.type), target) : null;
  if (unfit !== null) return unfit;
  if (link !== "relates" && (await leadsBack(ctx, link, from, to))) {
    return refuse(link === "parent" ? `${calls(target)} is already under it.` : `${calls(target)} already waits on it.`);
  }
  // From its own item a link may point anywhere: that's how it says what blocks it.
  const inReach = own === null || from === own || to === own || (link !== "parent" && parentOf(other) === own);
  let written: Written = refuse("It couldn't be saved just now.");
  const edges = createResourceEdgeApi(
    {
      state: { edges: [] },
      updateState: async (add) => {
        written = await change(ctx, writer, item, by, (record, at): Change => {
          if (!reaches(writer, record) || !inReach) return outside(writer);
          const added = add(record) as WorkItemRecord;
          if (added === record) return null;
          const kept = link !== "parent" ? added.edges : added.edges.map((edge) => (edge.validUntil === null && edge.type === "parent" && edge.to !== to ? { ...edge, validUntil: at } : edge));
          return { next: { ...added, edges: kept }, what: say("linked") };
        });
      },
    },
    {},
  );
  await edges.add({ from, to, type: link });
  return written;
}

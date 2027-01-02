/** Where the hub lives: a record for each capture, each note and each thing heard, one for the map, one for what the team is told, and a small one for the rest. All are the user's, on every conversation. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Capture, type Chart, type Desk, EMPTY_CHART, EMPTY_DESK, type Heard, HOW_OFTEN, KINDS, LONGEST, MOST, type Note, oneLine, overviewOf, pruned, Refused, TYPES } from "../ui/rules";

export const id = z.string().min(1).max(200);
export const kindSchema = z.enum(KINDS);
export const typeSchema = z.enum(TYPES);
export const captureSchema = z.object({
  id,
  kind: kindSchema,
  text: z.string(),
  situation: z.string(),
  conversation: z.string(),
  topic: z.string(),
  turn: z.string().optional(),
  by: z.enum(["you", "reply", "heard", "teammate", "outside"]),
  name: z.string(),
  at: z.number(),
  occurred: z.string().nullable().default(null),
  state: z.enum(["waiting", "filed", "aside"]),
  notes: z.array(z.string()),
  why: z.string(),
  sample: z.boolean(),
}) satisfies z.ZodType<Capture, z.ZodTypeDef, unknown>;
const by = z.enum(["you", "librarian"]);
export const noteSchema = z.object({
  id,
  title: z.string(),
  type: typeSchema,
  about: z.string(),
  tags: z.array(z.string()),
  body: z.string(),
  links: z.array(z.string()),
  sources: z.array(z.string()),
  made: z.number(),
  changed: z.number(),
  by,
  version: z.number(),
  past: z.array(z.object({ version: z.number(), title: z.string(), body: z.string(), at: z.number(), by })),
  confirmed: z.boolean().default(false),
  sample: z.boolean(),
}) satisfies z.ZodType<Note, z.ZodTypeDef, unknown>;
export const headSchema = noteSchema.omit({ body: true, past: true, sources: true, confirmed: true }).extend({ sources: z.number(), yours: z.boolean() });
const taskRef = z.object({ sessionId: z.string(), taskId: z.string() });
export const workSchema = z.object({
  id,
  title: z.string(),
  goal: z.string(),
  who: z.string(),
  captures: z.array(z.string()),
  at: z.number(),
  state: z.enum(["open", "handed", "done", "failed"]),
  task: taskRef.nullable().default(null),
  session: z.string().optional(),
  sample: z.boolean(),
});
export const mateSchema = z.object({ id, name: z.string().max(200), description: z.string().max(1_000) });
export const deskSchema = z.object({
  auto: z.enum(HOW_OFTEN),
  filing: z.number().nullable().default(null),
  ran: z.number(),
  last: z.object({ at: z.number(), captures: z.number(), aside: z.number(), notes: z.array(z.object({ id: z.string(), title: z.string(), fresh: z.boolean() })), work: z.number(), trouble: z.string() }).nullable().default(null),
  work: z.array(workSchema),
  team: z.array(mateSchema),
  listen: z.boolean().default(true),
  tell: z.boolean().default(true),
  chat: z.string().nullable().default(null),
  looked: z.object({ day: z.string(), seen: z.number(), kept: z.number() }).default(EMPTY_DESK.looked),
}) satisfies z.ZodType<Desk, z.ZodTypeDef, unknown>;

export const heardSchema = z.object({ id, said: z.string(), answer: z.string(), who: z.string(), task: z.string(), conversation: z.string(), turn: z.string().optional(), at: z.number(), taken: z.number(), tries: z.number() }) satisfies z.ZodType<Heard>;
const linkSchema = z.object({ a: z.string(), b: z.string(), why: z.string() });
export const chartSchema = z.object({
  at: z.number(),
  drawing: z.number().nullable().default(null),
  topics: z.array(z.object({ id, name: z.string(), notes: z.array(z.string()), own: z.boolean().default(false) })),
  links: z.array(linkSchema),
  twins: z.array(linkSchema),
  apart: z.array(z.string()),
  placed: z.record(z.string(), z.number()),
  trouble: z.string(),
}) satisfies z.ZodType<Chart, z.ZodTypeDef, unknown>;

/** The notes: the one thing here the user may name in any conversation. */
export const noteResources = { knowledgeHubNotes: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "knowledge-hub/notes/*", prefetchMode: "lazy", stateSchema: noteSchema, userVisible: true }) } as const;
/** What every teammate is told of the hub, ready to be read at the start of each turn. */
export const overview = { knowledgeHubOverview: defineResource({ ref: "knowledge-hub/overview", scope: "user", flowIsolation: false, stateSchema: z.object({ text: z.string() }), default: { text: "" } }) } as const;
export const resources = {
  ...overview,
  knowledgeHubChart: defineResource({ ref: "knowledge-hub/chart", scope: "user", flowIsolation: false, stateSchema: chartSchema, default: EMPTY_CHART as z.infer<typeof chartSchema> }),
  knowledgeHubHeard: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "knowledge-hub/heard/*", prefetchMode: "lazy", stateSchema: heardSchema }),
  knowledgeHubDesk: defineResource({ ref: "knowledge-hub/desk", scope: "user", flowIsolation: false, stateSchema: deskSchema, default: EMPTY_DESK as z.infer<typeof deskSchema> }),
  knowledgeHubCaptures: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "knowledge-hub/captures/*", prefetchMode: "lazy", stateSchema: captureSchema }),
  ...noteResources,
} as const;

/** An id from elsewhere as a record's key. */
export const keyOf = (prefix: string, given: string): string => `${prefix}-${given}`.replace(/[^\w-]/g, "-").slice(0, 120);

interface Ref<T> {
  readonly state: T;
}
interface Collection<T> {
  getOptional(key: string): Promise<Ref<T> | undefined>;
  list(): Promise<readonly Ref<T>[]>;
  create(key: string, state: T, options?: { replace?: boolean }): Promise<unknown>;
  delete(key: string): Promise<void>;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const held = (ctx: BlockContext) => ctx.resources as unknown as { knowledgeHubOverview: Ref<{ text: string }>; knowledgeHubChart: Ref<Chart>; knowledgeHubHeard: Collection<Heard>; knowledgeHubDesk: Ref<Desk>; knowledgeHubCaptures: Collection<Capture>; knowledgeHubNotes: Collection<Note> };

export const readDesk = (ctx: BlockContext): Desk => held(ctx).knowledgeHubDesk.state;
export const readChart = (ctx: BlockContext): Chart => held(ctx).knowledgeHubChart.state;
export const readOverview = (ctx: BlockContext): string => held(ctx).knowledgeHubOverview.state.text;
export const heardOf = async (ctx: BlockContext): Promise<Heard[]> => (await held(ctx).knowledgeHubHeard.list()).map((ref) => ref.state);
export const putHeard = (ctx: BlockContext, one: Heard) => held(ctx).knowledgeHubHeard.create(one.id, one, { replace: true });
export const dropHeard = (ctx: BlockContext, key: string) => held(ctx).knowledgeHubHeard.delete(key);
export const capturesOf = async (ctx: BlockContext): Promise<Capture[]> => (await held(ctx).knowledgeHubCaptures.list()).map((ref) => ref.state);
export const notesOf = async (ctx: BlockContext): Promise<Note[]> => (await held(ctx).knowledgeHubNotes.list()).map((ref) => ref.state);
export const captureOf = async (ctx: BlockContext, key: string): Promise<Capture | undefined> => (await held(ctx).knowledgeHubCaptures.getOptional(key))?.state;
export const noteOf = async (ctx: BlockContext, key: string): Promise<Note | undefined> => (await held(ctx).knowledgeHubNotes.getOptional(key))?.state;
export const putCapture = (ctx: BlockContext, one: Capture) => held(ctx).knowledgeHubCaptures.create(one.id, one, { replace: true });
export const putNote = (ctx: BlockContext, one: Note) => held(ctx).knowledgeHubNotes.create(one.id, one, { replace: true });
export const dropCapture = (ctx: BlockContext, key: string) => held(ctx).knowledgeHubCaptures.delete(key);
export const dropNote = (ctx: BlockContext, key: string) => held(ctx).knowledgeHubNotes.delete(key);

/** Change a record as it is now, in one step: filing, teammates and the user write at the same time. */
const update = <S, R>(ref: Ref<S>, next: (now: S) => { state: S; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;
export const changeDesk = <R>(ctx: BlockContext, next: (now: Desk) => { state: Desk; result: R }): Promise<R> => update(held(ctx).knowledgeHubDesk, next);
export const changeChart = (ctx: BlockContext, next: (now: Chart) => Chart): Promise<Chart> => update(held(ctx).knowledgeHubChart, (now) => ((now = next(now)), { state: now, result: now }));
/** Once the notes changed: the map loses what is gone, and the team's overview says what holds now. */
export async function settle(ctx: BlockContext): Promise<void> {
  const notes = await notesOf(ctx);
  const ids = new Set(notes.map((one) => one.id));
  const chart = await changeChart(ctx, (now) => pruned(now, ids));
  const text = readDesk(ctx).tell ? overviewOf(notes, chart.topics) : "";
  if (text !== readOverview(ctx)) await update(held(ctx).knowledgeHubOverview, () => ({ state: { text }, result: null }));
}
export async function changeNote(ctx: BlockContext, key: string, next: (now: Note) => Note): Promise<Note> {
  const ref = await held(ctx).knowledgeHubNotes.getOptional(key);
  if (ref === undefined) throw new Refused("That note isn't here any more.");
  return update(ref, (now) => {
    const state = next(now);
    return { state, result: state };
  });
}
/** Change a capture, or nothing when it is gone. */
export async function changeCapture(ctx: BlockContext, key: string, next: (now: Capture) => Capture): Promise<void> {
  const ref = await held(ctx).knowledgeHubCaptures.getOptional(key);
  if (ref !== undefined) await update(ref, (now) => ({ state: next(now), result: null }));
}

export type Keeping = Pick<Capture, "text" | "by" | "name"> & Partial<Pick<Capture, "id" | "kind" | "situation" | "conversation" | "topic" | "turn" | "occurred" | "state" | "why">>;
/** Keep `one` in the inbox, word for word. The same capture sent twice is kept once. */
export async function keep(ctx: BlockContext, one: Keeping): Promise<{ capture: Capture; again: boolean }> {
  if (one.text.trim() === "") throw new Refused("There is nothing to keep.");
  if (one.text.length > LONGEST.text) throw new Refused(`One capture holds up to ${LONGEST.text.toLocaleString("en")} characters. Keep it in parts.`);
  const key = one.id ?? `c-${crypto.randomUUID()}`;
  const before = await captureOf(ctx, key);
  if (before !== undefined) return { capture: before, again: true };
  if ((await held(ctx).knowledgeHubCaptures.list()).length >= MOST.captures) throw new Refused(`The hub holds ${MOST.captures.toLocaleString("en")} captures. Delete some first.`);
  const capture: Capture = {
    id: key,
    kind: one.kind ?? "thought",
    text: one.text,
    situation: (one.situation ?? "").slice(0, LONGEST.situation),
    conversation: one.conversation ?? "",
    topic: (one.topic ?? "").slice(0, LONGEST.topic),
    ...(one.turn === undefined ? {} : { turn: one.turn }),
    by: one.by,
    name: oneLine(one.name, LONGEST.name),
    at: Date.now(),
    occurred: one.occurred ?? null,
    state: one.state ?? "waiting",
    notes: [],
    why: one.why ?? "",
    sample: false,
  };
  await putCapture(ctx, capture);
  await clearSamples(ctx);
  return { capture, again: false };
}

/** Take the sample out. The first real thing kept does it too. */
export async function clearSamples(ctx: BlockContext): Promise<void> {
  if (readDesk(ctx).work.some((one) => one.sample)) await changeDesk(ctx, (now) => ({ state: { ...now, work: now.work.filter((one) => !one.sample), last: null }, result: null }));
  const [captures, notes] = await Promise.all([capturesOf(ctx), notesOf(ctx)]);
  const any = captures.some((one) => one.sample) || notes.some((one) => one.sample);
  await Promise.all([...captures.filter((one) => one.sample).map((one) => dropCapture(ctx, one.id)), ...notes.filter((one) => one.sample).map((one) => dropNote(ctx, one.id))]);
  if (any) await settle(ctx);
}

/** `work`'s answer, with a refusal as words instead of a failure. */
export async function inWords<T extends object>(work: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
}

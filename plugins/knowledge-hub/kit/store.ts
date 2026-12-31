/** Where the hub lives: a record for each capture and each note, and one small one for the rest. All are the user's, on every conversation. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Capture, type Desk, EMPTY_DESK, HOW_OFTEN, KINDS, LONGEST, MOST, type Note, oneLine, Refused, TYPES } from "../ui/rules";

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
  by: z.enum(["you", "reply", "teammate", "outside"]),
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
  sample: z.boolean(),
}) satisfies z.ZodType<Note, z.ZodTypeDef, unknown>;
export const headSchema = noteSchema.omit({ body: true, past: true, sources: true }).extend({ sources: z.number() });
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
}) satisfies z.ZodType<Desk, z.ZodTypeDef, unknown>;

export const resources = {
  knowledgeHubDesk: defineResource({ scope: "user", flowIsolation: false, stateSchema: deskSchema, default: EMPTY_DESK as z.infer<typeof deskSchema> }),
  knowledgeHubCaptures: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "knowledge-hub-captures/*", prefetchMode: "lazy", stateSchema: captureSchema }),
  knowledgeHubNotes: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "knowledge-hub-notes/*", prefetchMode: "lazy", stateSchema: noteSchema }),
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
const held = (ctx: BlockContext) => ctx.resources as unknown as { knowledgeHubDesk: Ref<Desk>; knowledgeHubCaptures: Collection<Capture>; knowledgeHubNotes: Collection<Note> };

export const readDesk = (ctx: BlockContext): Desk => held(ctx).knowledgeHubDesk.state;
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

export type Keeping = Pick<Capture, "text" | "by" | "name"> & Partial<Pick<Capture, "id" | "kind" | "situation" | "conversation" | "topic" | "occurred">>;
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
    by: one.by,
    name: oneLine(one.name, LONGEST.name),
    at: Date.now(),
    occurred: one.occurred ?? null,
    state: "waiting",
    notes: [],
    why: "",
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
  await Promise.all([...captures.filter((one) => one.sample).map((one) => dropCapture(ctx, one.id)), ...notes.filter((one) => one.sample).map((one) => dropNote(ctx, one.id))]);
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

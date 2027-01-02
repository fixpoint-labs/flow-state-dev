/** What the plugin keeps, per user: the library, one record per questionnaire, and the texts behind them. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext, ResourceFile } from "@flow-state-dev/core/types";
import { z } from "zod";
import { CHOICES, EMPTY, type Library, LONGEST, type Questionnaire, Refused } from "../ui/rules";

export const id = z.string().regex(/^[\w-]{1,80}$/);
export const choice = z.enum(CHOICES).nullable().default(null);
const wording = z.object({ says: z.string(), after: z.string().nullable().default(null), under: z.string() });
export const source = z.object({ doc: z.string().nullable().default(null), name: z.string().max(300), words: z.string().max(4_000).nullable().default(null) }).nullable().default(null);
const known = z.object({
  id,
  wordings: z.array(wording),
  choice,
  answer: z.string(),
  owner: z.string(),
  source,
  reviewBy: z.string(),
  version: z.number(),
  at: z.number(),
  lost: z.boolean(),
  past: z.array(z.object({ version: z.number(), choice, answer: z.string(), at: z.number() })),
});
export const librarySchema = z.object({
  answers: z.array(known),
  documents: z.array(z.object({ id, name: z.string(), length: z.number(), at: z.number() })),
  owner: z.string(),
  months: z.number(),
  sample: z.boolean(),
});
const quote = z.object({ doc: z.string(), name: z.string(), before: z.string(), words: z.string(), after: z.string() });
export const beside = z.array(z.object({ name: z.string().max(80), text: z.string().max(LONGEST.beside) })).max(4);
const item = z.object({
  id,
  tab: z.number(),
  row: z.number(),
  section: z.string(),
  question: z.string(),
  before: z.string().nullable().default(null),
  also: beside,
  status: z.enum(["todo", "gap", "match", "draft", "ready"]),
  by: z.enum(["library", "model", "user", "reply"]).nullable().default(null),
  choice,
  answer: z.string(),
  from: z.object({ id, version: z.number() }).nullable().default(null),
  quotes: z.array(quote),
  missing: z.string().nullable().default(null),
  near: z.string().nullable().default(null),
  failed: z.boolean(),
  not: z.array(z.string()),
  approvedAt: z.number().nullable().default(null),
  sent: z.object({ choice, answer: z.string() }).nullable().default(null),
  seen: z.number().nullable().default(null),
});
export const columns = z.object({ question: z.number().int().min(0), choice: z.number().int().min(0).nullable().default(null), answer: z.number().int().min(0).nullable().default(null) });
export const questionnaireSchema = z.object({
  id,
  name: z.string(),
  customer: z.string(),
  due: z.string().nullable().default(null),
  at: z.number(),
  sentAt: z.number().nullable().default(null),
  file: z.string().nullable().default(null),
  tabs: z.array(z.object({ name: z.string(), columns, loose: z.array(z.number()) })),
  items: z.array(item),
  removed: z.array(item),
  run: z.object({ id: z.string(), beat: z.number() }).nullable().default(null),
});
const originalSchema = z.object({ tabs: z.array(z.array(z.array(z.string()))) });
const textSchema = z.object({ name: z.string(), text: z.string() });

const perUser = { scope: "user", flowIsolation: false, prefetchMode: "lazy" } as const;
export const resources = {
  library: defineResource({ scope: "user", flowIsolation: false, ref: "questionnaires/library", stateSchema: librarySchema, default: EMPTY as z.infer<typeof librarySchema> }),
  questionnaires: defineResourceCollection({ ...perUser, pattern: "questionnaires/forms/*", stateSchema: questionnaireSchema }),
  /** What each questionnaire came in, for giving it back as it was: its rows, and as its content the Excel file. Read only then. */
  originals: defineResourceCollection({ ...perUser, pattern: "questionnaires/originals/*", stateSchema: originalSchema, client: { content: { read: true } } }),
  texts: defineResourceCollection({ ...perUser, pattern: "questionnaires/texts/*", stateSchema: textSchema }),
} as const;

type Ref<T> = { readonly state: T; updateState: (next: (now: T) => T) => Promise<unknown>; setState: (next: T) => Promise<unknown>; writeFile: (file: ResourceFile) => Promise<void> };
type Many<T> = { getOptional: (id: string) => Promise<Ref<T> | undefined>; list: () => Promise<Ref<T>[]>; create: (id: string, state: T, options?: { replace?: boolean }) => Promise<Ref<T>>; delete: (id: string) => Promise<unknown> };
type Held = { library: Ref<Library>; questionnaires: Many<Questionnaire>; originals: Many<z.infer<typeof originalSchema>>; texts: Many<z.infer<typeof textSchema>> };
export const held = (ctx: BlockContext): Held => ctx.resources as unknown as Held;

/** One step on a record as it is stored now, not as this request first read it. Several looks and the user write at once, and the write alone gives up after three tries. */
const step = async <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => (await retryOnConflict(() => updateStateWith(ref as never, next as never))) as R;

export const changeLibrary = (ctx: BlockContext, next: (now: Library) => Library): Promise<Library> =>
  step(held(ctx).library, (now) => {
    const state = next(now);
    return { state, result: state };
  });
/** The same, for a change that has something to tell besides the library. */
export const tellLibrary = <R>(ctx: BlockContext, next: (now: Library) => { state: Library; result: R }): Promise<R> => step(held(ctx).library, next);
export const freshLibrary = (ctx: BlockContext): Promise<Library> => changeLibrary(ctx, (now) => now);

export async function changeQuestionnaire(ctx: BlockContext, which: string, next: (now: Questionnaire) => Questionnaire): Promise<Questionnaire> {
  const ref = await held(ctx).questionnaires.getOptional(which);
  if (ref === undefined) throw new Refused("That questionnaire was removed.");
  return step(ref, (now) => {
    const state = next(now);
    return { state, result: state };
  });
}
export const freshQuestionnaire = (ctx: BlockContext, which: string): Promise<Questionnaire> => changeQuestionnaire(ctx, which, (now) => now);
export const allQuestionnaires = async (ctx: BlockContext): Promise<Questionnaire[]> => (await held(ctx).questionnaires.list()).map((ref) => ref.state).sort((a, b) => b.at - a.at);

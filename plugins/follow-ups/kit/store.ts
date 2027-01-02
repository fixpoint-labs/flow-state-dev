/** Where it is kept: one record per user that the screens read, and the text of each meeting's notes apart from it. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { readCommitted, retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, apply, type Book, CHANGES, EMPTY, Refused } from "../ui/rules";

const day = z.string().nullable();
const said = z.object({ note: z.string(), day: z.string(), quote: z.string() });
const promise = z.object({
  id: z.string(),
  who: z.string().nullable(),
  what: z.string(),
  to: z.string().nullable(),
  due: day,
  words: z.string().nullable(),
  status: z.enum(["proposed", "open", "done", "dropped", "skipped"]),
  day: z.string(),
  said: z.array(said),
  moves: z.array(z.object({ from: day, to: day, said: said.nullable() })),
  closed: z.object({ day: z.string(), said: said.nullable() }).nullable(),
  nudged: z.array(z.string()),
});
const news = z.object({ id: z.string(), promise: z.string(), kind: z.enum(CHANGES), due: day, words: z.string().nullable(), said });
/** `Book` as it is stored. The last line has the compiler hold the two together. */
export const bookSchema = z.object({
  me: z.array(z.string()),
  notes: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      day: z.string(),
      at: z.number(),
      state: z.enum(["reading", "read", "failed"]),
      found: z.object({ fresh: z.number(), changes: z.number(), again: z.number(), left: z.number() }).nullable(),
    }),
  ),
  promises: z.array(promise),
  changes: z.array(news),
  undo: z.object({ of: z.number(), promises: z.array(promise), changes: z.array(news) }).nullable(),
  sample: z.boolean(),
  last: z.number(),
  version: z.number(),
}) satisfies z.ZodType<Book, z.ZodTypeDef, unknown>;
const textSchema = z.object({ text: z.string() });

export const resources = {
  followUps: defineResource({ ref: "follow-ups/promises", scope: "user", flowIsolation: false, stateSchema: bookSchema, default: EMPTY as z.infer<typeof bookSchema> }),
  followUpsNotes: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "follow-ups/notes/*", stateSchema: textSchema }),
} as const;

interface Ref<T> {
  readonly state: T;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const held = (ctx: BlockContext) =>
  ctx.resources as unknown as {
    followUps: Ref<Book>;
    followUpsNotes: { getOptional(key: string): Promise<Ref<{ text: string }> | undefined>; create(key: string, state: { text: string }, options: { replace: true }): Promise<unknown>; delete(key: string): Promise<unknown> };
  };

export const readBook = (ctx: BlockContext): Book => held(ctx).followUps.state;
/** The record with what other requests wrote since this one began. */
export const bookNow = async (ctx: BlockContext): Promise<Book> => ((await readCommitted(held(ctx).followUps as never, (book) => book)) as Book | undefined) ?? readBook(ctx);

/** What an action answers: the record after it, so the window that made it needn't wait for its next read. */
export const changedSchema = z.object({ book: bookSchema, refused: z.string().optional() });
export interface Changed {
  readonly book: Book;
  readonly refused?: string;
}
/** Do what `decide` says to the record as it is now, in one step. A refusal comes back in words. */
export const change = (ctx: BlockContext, decide: Act | ((now: Book) => Act)): Promise<Changed> =>
  retryOnConflict(() =>
    updateStateWith(held(ctx).followUps as never, ((now: Book): { state: Book; result: Changed } => {
      try {
        const book = apply(now, typeof decide === "function" ? decide(now) : decide, Date.now());
        return { state: book, result: { book } };
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: now, result: { book: now, refused: error.message } };
      }
    }) as never),
  ) as Promise<Changed>;

export const keepText = (ctx: BlockContext, note: string, text: string) => held(ctx).followUpsNotes.create(note, { text }, { replace: true });
export const textOf = async (ctx: BlockContext, note: string): Promise<string | undefined> => (await held(ctx).followUpsNotes.getOptional(note))?.state.text;
export const dropTexts = async (ctx: BlockContext, notes: readonly string[]): Promise<void> => void (await Promise.all(notes.map((note) => held(ctx).followUpsNotes.delete(note))));

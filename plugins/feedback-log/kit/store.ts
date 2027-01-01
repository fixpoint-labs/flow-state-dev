/** Where the log lives: one record per user with what is counted, and one per source with its text, read only when it is needed. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { added, apply, type Edit, EMPTY, type Entry, type Log, Refused, type Source, tidy } from "../ui/rules";

export const id = z.string().min(1).max(80);
export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null);
export const linkSchema = z
  .object({ title: z.string().max(300), url: z.string().max(2_000).regex(/^https?:/i).nullable().default(null), task: z.object({ sessionId: z.string().max(200), taskId: z.string().max(200) }).nullable().default(null) })
  .nullable()
  .default(null);
export const themeSchema = z.object({
  id,
  title: z.string().max(200),
  about: z.string().max(400),
  state: z.enum(["proposed", "open", "shipped"]),
  into: z.string().nullable().default(null),
  link: linkSchema,
  shippedOn: day,
  told: z.array(z.string()),
  alike: z.boolean(),
});
export const requestState = z.enum(["suggested", "counted", "skipped"]);
const logSchema = z.object({
  themes: z.array(themeSchema),
  customers: z.array(z.object({ id, name: z.string(), was: z.array(z.string()), company: z.boolean(), emails: z.array(z.string()), into: z.string().nullable().default(null), apart: z.array(z.string()) })),
  requests: z.array(
    z.object({
      id,
      source: id,
      entry: z.number(),
      quote: z.string(),
      gist: z.string(),
      customer: z.string().nullable().default(null),
      person: z.string(),
      email: z.string(),
      date: day,
      theme: z.string().nullable().default(null),
      state: requestState,
      placed: z.boolean(),
    }),
  ),
  sources: z.array(
    z.object({
      id,
      title: z.string(),
      kind: z.enum(["paste", "csv", "reply", "team"]),
      at: z.number(),
      entries: z.number(),
      marks: z.array(z.string()),
      left: z.array(z.number()),
      parts: z.number(),
      state: z.enum(["waiting", "reading", "done"]),
      beat: z.number(),
      trouble: z.string().nullable().default(null),
      invented: z.number(),
      repeated: z.number(),
    }),
  ),
  releases: z.array(z.object({ id, title: z.string(), on: day, against: z.array(z.string()), findings: z.array(z.object({ theme: z.string(), says: z.enum(["answered", "mentioned"]), proof: z.string(), under: z.string() })) })),
  replies: z.array(z.object({ customer: z.string(), themes: z.array(z.string()), text: z.string() })),
  sample: z.boolean(),
  version: z.number(),
});
export const entrySchema = z.object({ text: z.string(), customer: z.string(), person: z.string(), email: z.string(), date: day });

export const resources = {
  feedbackLog: defineResource({ ref: "feedback-log/log", scope: "user", flowIsolation: false, stateSchema: logSchema, default: EMPTY as z.infer<typeof logSchema> }),
  feedbackTexts: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "feedback-log/texts/*", prefetchMode: "lazy", stateSchema: z.object({ entries: z.array(entrySchema) }) }),
} as const;

type Texts = { getOptional(key: string): Promise<{ state: { entries: Entry[] } } | undefined>; create(key: string, state: { entries: readonly Entry[] }, options?: { replace?: boolean }): Promise<unknown>; delete(key: string): Promise<void> };
const refs = (ctx: BlockContext) => ctx.resources as unknown as { feedbackLog: { readonly state: Log }; feedbackTexts: Texts };

export const newId = (): string => crypto.randomUUID();
export const readLog = (ctx: BlockContext): Log => refs(ctx).feedbackLog.state;
export const textsOf = (ctx: BlockContext): Texts => refs(ctx).feedbackTexts;
export const entriesOf = async (ctx: BlockContext, source: string): Promise<Entry[]> => (await textsOf(ctx).getOptional(source))?.state.entries ?? [];

/** Change the log as it is now, in one step: the parts of a reading and the user write at the same time. */
export const change = <T>(ctx: BlockContext, next: (now: Log) => { log: Log; result: T }): Promise<T> =>
  retryOnConflict(() =>
    updateStateWith(refs(ctx).feedbackLog as never, ((now: Log) => {
      const { log, result } = next(now);
      return { state: log === now ? now : { ...tidy(log), version: now.version + 1 }, result };
    }) as never),
  ) as Promise<T>;

/** What a change came to: a refusal in words, or the edit that takes it back. */
export interface Outcome {
  readonly refused?: string;
  readonly undo?: Edit;
}
export async function inWords<T extends object>(work: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
}
export const edit = (ctx: BlockContext, what: Edit): Promise<Outcome> =>
  inWords(() =>
    change(ctx, (now) => {
      const { log, undo } = apply(now, what, Date.now(), newId);
      return { log, result: undo === undefined ? {} : { undo } };
    }),
  );
/** Keep a new source's text, leaving out what was read before. Nothing is read yet. */
export const keep = (ctx: BlockContext, source: Pick<Source, "id" | "title" | "kind">, entries: readonly Entry[]): Promise<{ refused?: string }> =>
  inWords(async () => {
    const kept = await change(ctx, (now) => {
      const done = added(now, source, entries, Date.now());
      return { log: done.log, result: done.entries };
    });
    await textsOf(ctx).create(source.id, { entries: kept }, { replace: true });
    return {};
  });

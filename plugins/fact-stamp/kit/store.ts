/** Where the drafts live: one record per user, shared by the screens and the checker's tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Desk, EMPTY, Refused, type Work } from "../ui/rules";

const id = z.string().min(1).max(80);
const stamp = z.object({
  kind: z.enum(["checked", "disputed", "none"]),
  by: z.string(),
  why: z.string(),
  source: z.object({ title: z.string(), at: z.string() }).nullable().default(null),
  passage: z.string(),
  looked: z.array(z.string()),
  wording: z.string().nullable().default(null),
});
export const writer = z.object({ name: z.string().max(80), model: z.string().max(120) }).nullable().default(null);
export const against = z.object({ name: z.string().max(80), text: z.string() }).nullable().default(null);
export const deskSchema = z.object({
  drafts: z.array(
    z.object({
      id,
      text: z.string(),
      against,
      writer,
      reply: z.string().nullable().default(null),
      stamper: z.object({ model: z.string(), same: z.boolean() }),
      conversation: id,
      at: z.number(),
      read: z.boolean(),
      spent: z.string().nullable().default(null),
      claims: z.array(z.object({ id, says: z.string(), start: z.number(), stamp: stamp.nullable().default(null), was: z.object({ says: z.string(), stamp }).nullable().default(null), kept: z.object({ note: z.string() }).nullable().default(null), near: z.object({ passage: z.string(), source: z.object({ title: z.string(), at: z.string() }) }).nullable().default(null) })),
      trouble: z.string().nullable().default(null),
    }),
  ),
  version: z.number(),
});

export const resources = {
  factStamp: defineResource({ scope: "user", flowIsolation: false, stateSchema: deskSchema, default: EMPTY as z.infer<typeof deskSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { factStamp: { readonly state: Desk } }).factStamp;
/** One step on the desk as it is now. Several conversations and the user can write at once, and the write alone gives up after three tries. */
const step = async <T>(ctx: BlockContext, next: (now: Desk) => { state: Desk; result: T }): Promise<T> => (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, next as never))) as T;
export const readDesk = (ctx: BlockContext): Desk => refOf(ctx).state;
/** The desk for a screen, which reads it every two seconds: without the text of the sources, which it doesn't show. */
export const forScreens = (desk: Desk): Desk => ({ ...desk, drafts: desk.drafts.map((draft) => (draft.against === null ? draft : { ...draft, against: { ...draft.against, text: "" } })) });
/** The desk as it is now. A teammate's turn is one long request, and `readDesk` in it doesn't see what the screens changed meanwhile. */
export const freshDesk = async (ctx: BlockContext): Promise<Desk> => step(ctx, (now) => ({ state: now, result: now }));

/** Do `work` on the desk as it is now, in one step. A refusal comes back in words. */
export const change = (ctx: BlockContext, work: Work): Promise<{ desk: Desk; refused?: string }> =>
  step<{ desk: Desk; refused?: string }>(ctx, (now) => {
    try {
      const desk = apply(now, work);
      return { state: desk, result: { desk } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { desk: now, refused: error.message } };
    }
  });

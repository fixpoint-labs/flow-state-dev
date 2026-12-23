/** Where the drafts live: one record per user, shared by the screens and the checker's tools. */
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Desk, EMPTY, Refused, type Work } from "../ui/rules";

const id = z.string().min(1).max(80);
const stamp = z.object({
  kind: z.enum(["checked", "disputed", "none"]),
  by: z.string(),
  why: z.string(),
  source: z.object({ title: z.string(), at: z.string() }).nullable(),
  passage: z.string(),
  looked: z.array(z.string()),
  wording: z.string().nullable(),
});
export const writer = z.object({ name: z.string().max(80), model: z.string().max(120) }).nullable();
export const deskSchema = z.object({
  drafts: z.array(
    z.object({
      id,
      text: z.string(),
      writer,
      reply: z.string().nullable(),
      stamper: z.object({ model: z.string(), same: z.boolean() }),
      conversation: id,
      at: z.number(),
      read: z.boolean(),
      more: z.boolean(),
      claims: z.array(z.object({ id, says: z.string(), start: z.number(), stamp: stamp.nullable(), was: z.object({ says: z.string(), stamp }).nullable() })),
      trouble: z.string().nullable(),
    }),
  ),
  version: z.number(),
});

export const resources = {
  factStamp: defineResource({ scope: "user", flowIsolation: false, stateSchema: deskSchema, default: EMPTY as z.infer<typeof deskSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { factStamp: { readonly state: Desk } }).factStamp;
export const readDesk = (ctx: BlockContext): Desk => refOf(ctx).state;
/** The desk as it is now. A teammate's turn is one long request, and `readDesk` in it doesn't see what the screens changed meanwhile. */
export const freshDesk = async (ctx: BlockContext): Promise<Desk> => (await updateStateWith(refOf(ctx) as never, (now: Desk) => ({ state: now, result: now }) as never)) as Desk;

/** Do `work` on the desk as it is now, in one step. A refusal comes back in words. */
export async function change(ctx: BlockContext, work: Work): Promise<{ desk: Desk; refused?: string }> {
  return (await updateStateWith(refOf(ctx) as never, (now: Desk) => {
    try {
      const desk = apply(now, work);
      return { state: desk, result: { desk } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { desk: now, refused: error.message } } as never;
    }
  })) as { desk: Desk; refused?: string };
}

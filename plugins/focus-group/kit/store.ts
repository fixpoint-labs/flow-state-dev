/** Where the record lives: one per user, shared by the screen, the model's answers and Moderator. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Desk, type Edit, EMPTY, isDay, LONGEST, MOST, Refused } from "../ui/rules";

const id = z.string().min(1).max(60);
export const day = z.string().max(10).refine(isDay, "That isn't a day.");
const status = z.enum(["open", "shipped", "declined"]);
const shipped = z.object({ release: id.nullable(), date: day, proof: z.string().max(LONGEST.proof).nullable() }).nullable();
const want = z.string().max(LONGEST.want);

const voice = z.object({ id, who: z.string(), date: z.string(), quote: z.string(), batch: z.string(), told: z.boolean(), reply: z.string().nullable() });
const finding = z.object({ request: id, says: z.enum(["answered", "mentioned"]), proof: z.string() });
export const deskSchema = z.object({
  requests: z.array(z.object({ id, want: z.string(), status, shipped, voices: z.array(voice) })),
  releases: z.array(z.object({ id, name: z.string(), date: z.string(), draft: z.boolean(), findings: z.array(finding), missing: z.array(id) })),
  version: z.number(),
});

/** The changes the screen may send. The rest follow a model's answer. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("unadd"), batch: id }),
  z.object({ do: z.literal("publish"), release: id, date: day }),
  z.object({ do: z.literal("unrelease"), release: id }),
  z.object({ do: z.literal("status"), request: id, status, shipped }),
  z.object({ do: z.literal("rename"), request: id, want }),
  z.object({ do: z.literal("join"), request: id, into: id }),
  z.object({ do: z.literal("separate"), from: id, voices: z.array(id).max(MOST.voices), id, want }),
  z.object({ do: z.literal("told"), voices: z.array(id).max(MOST.voices), told: z.boolean() }),
  z.object({ do: z.literal("removeVoice"), voice: id }),
  z.object({ do: z.literal("remove"), request: id }),
]);

export const resources = {
  customerRequests: defineResource({ scope: "user", flowIsolation: false, stateSchema: deskSchema, default: EMPTY as z.infer<typeof deskSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { customerRequests: { readonly state: Desk } }).customerRequests;
export const readDesk = (ctx: BlockContext): Desk => refOf(ctx).state;

export interface Changed {
  readonly desk: Desk;
  readonly refused?: string;
}
/** Make `edit` on the record as it is now, in one step. A refusal comes back in words. */
export async function change(ctx: BlockContext, edit: Edit): Promise<Changed> {
  // Two windows can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() =>
    updateStateWith(refOf(ctx) as never, (held: Desk) => {
      try {
        const desk = apply(held, edit, () => crypto.randomUUID());
        return { state: desk, result: { desk } } as never;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: held, result: { desk: held, refused: error.message } } as never;
      }
    }),
  )) as Changed;
}

/** Where the night lives: one record per user, shared by the screens, the hook that hears endings, and Owl's tools. */
import { randomUUID } from "node:crypto";
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, type Heard, type Night, NO_NIGHT, Refused } from "../ui/rules";

const id = z.string().min(1).max(80);
const job = z.object({ id, text: z.string(), to: id, toName: z.string().max(80), codeWith: z.string().max(80).nullable() });
export const nightSchema = z.object({
  startedAt: z.number().nullable(),
  jobs: z.array(
    job.extend({
      turn: z.number(),
      next: z.string(),
      handedAt: z.number().nullable(),
      taskId: z.string().nullable(),
      refused: z.string().nullable(),
      ending: z.object({ how: z.enum(["completed", "errored", "cancelled"]), said: z.string(), at: z.number() }).nullable(),
      signed: z.object({ as: z.enum(["done", "blocked", "needs"]), line: z.string() }).nullable(),
    }),
  ),
  version: z.number(),
});

/** The edits a screen may send. How a task ended, and what Owl made of it, are never a screen's to say. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("add"), job }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("start") }),
  z.object({ do: z.literal("hand"), id, turn: z.number().int().nonnegative() }),
  z.object({ do: z.literal("filed"), id, turn: z.number().int().positive(), taskId: id }),
  z.object({ do: z.literal("refused"), id, why: z.string() }),
  z.object({ do: z.literal("clear") }),
]);

export const resources = {
  nightShift: defineResource({ scope: "user", flowIsolation: false, stateSchema: nightSchema, default: NO_NIGHT as z.infer<typeof nightSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { nightShift: { readonly state: Night } }).nightShift;

export const readNight = (ctx: BlockContext): Night => refOf(ctx).state;

/** Make one edit on the night as it is now. A refusal comes back in words and changes nothing. */
export async function editNight(ctx: BlockContext, edit: Edit | Heard): Promise<{ night: Night; refused?: string }> {
  const fresh = randomUUID();
  // Endings, Owl and the screens can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, (now: Night) => {
    try {
      const night = apply(now, edit, fresh);
      return { state: night, result: { night } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { night: now, refused: error.message } } as never;
    }
  }))) as { night: Night; refused?: string };
}

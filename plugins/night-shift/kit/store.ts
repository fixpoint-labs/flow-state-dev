/** Where the list lives: one record per user, shared by the screens, the hook that hears endings, and the checker's tools. */
import { randomUUID } from "node:crypto";
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, type Heard, type JobList, NO_JOBS, Refused } from "../ui/rules";

const id = z.string().min(1).max(80);
const ending = z.object({ how: z.enum(["completed", "errored", "cancelled"]), said: z.string(), at: z.number() }).nullable();
const signed = z.object({ as: z.enum(["done", "blocked", "needs"]), line: z.string(), quote: z.string().nullable() }).nullable();
const job = z.object({ id, text: z.string(), to: id, toName: z.string().max(80), codeWith: z.string().max(80).nullable() });
export const listSchema = z.object({
  startedAt: z.number().nullable(),
  jobs: z.array(
    job.extend({
      turn: z.number(),
      next: z.string(),
      handedAt: z.number().nullable(),
      taskId: z.string().nullable(),
      refused: z.string().nullable(),
      ending,
      signed,
      settled: z.boolean(),
      before: z.object({ taskId: z.string().nullable(), ending, signed, settled: z.boolean() }).nullable().default(null),
    }),
  ),
  version: z.number(),
});

/** The edits a screen may send. How a task ended, and what the checker made of it, are never a screen's to say. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("add"), job }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("start") }),
  z.object({ do: z.literal("hand"), id, turn: z.number().int().nonnegative() }),
  z.object({ do: z.literal("filed"), id, turn: z.number().int().positive(), taskId: id }),
  z.object({ do: z.literal("refused"), id, why: z.string() }),
  z.object({ do: z.literal("settle"), id, turn: z.number().int().positive(), done: z.boolean() }),
  z.object({ do: z.literal("clear"), ids: z.array(id).max(50) }),
]);

export const resources = {
  nightShift: defineResource({ scope: "user", flowIsolation: false, stateSchema: listSchema, default: NO_JOBS as z.infer<typeof listSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { nightShift: { readonly state: JobList } }).nightShift;

export const readList = (ctx: BlockContext): JobList => refOf(ctx).state;

/** Make one edit on the list as it is now. A refusal comes back in words and changes nothing. */
export async function editList(ctx: BlockContext, edit: Edit | Heard): Promise<{ list: JobList; refused?: string }> {
  const fresh = randomUUID();
  // Endings, the checker and the screens can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, (now: JobList) => {
    try {
      const list = apply(now, edit, fresh);
      return { state: list, result: { list } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { list: now, refused: error.message } } as never;
    }
  }))) as { list: JobList; refused?: string };
}

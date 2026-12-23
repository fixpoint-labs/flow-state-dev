/** Where the group lives: one record per user, shared by the screen, the customers' answers and Moderator. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, type Group, LONGEST, NO_GROUP, Refused } from "../ui/rules";
import { MODELS } from "./models";

const id = z.string().min(1).max(60);
const ask = z.object({ topic: z.string().max(LONGEST.topic), want: z.string().max(LONGEST.want), showId: id, showName: z.string().max(LONGEST.name), date: z.string().max(10), passed: z.array(id).max(100) });
const waiting = ask.nullable();
const left = id.nullable();
const feeling = z.enum(["keen", "fine", "unsure", "against"]);
const kind = z.enum(["release", "idea"]);
export const seat = z.object({ id, job: z.string(), uses: z.string(), model: z.string() });

const answer = z.object({
  who: id,
  state: z.enum(["thinking", "done", "failed"]),
  run: z.string(),
  since: z.number(),
  said: z.string(),
  feeling,
  model: z.string(),
  grudge: waiting,
  settled: z.object({ topic: z.string(), proof: z.string() }).nullable(),
  asked: z.object({ topic: z.string(), want: z.string() }).nullable(),
  talk: z.array(z.object({ you: z.string(), said: z.string() })),
});
export const groupSchema = z.object({
  product: z.string(),
  people: z.array(seat.extend({ waiting, left })),
  shows: z.array(z.object({ id, name: z.string(), date: z.string(), kind, text: z.string(), at: z.number(), answers: z.array(answer), before: z.array(z.object({ id, waiting, left })), gone: left })),
  facts: z.array(z.string()),
  version: z.number(),
});

/** The edits the screen may send. Everything else happens through a model's answer. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("clear") }),
  z.object({ do: z.literal("takeBack"), show: id }),
  z.object({ do: z.literal("settle"), who: id, how: z.enum(["fixed", "have"]) }),
  z.object({ do: z.literal("unsettle"), who: id, ask, left, fact: z.string().max(LONGEST.want).nullable() }),
  z.object({ do: z.literal("model"), who: id, model: z.enum(MODELS) }),
]);
export const showSchema = z.object({ id, name: z.string(), date: z.string(), kind, text: z.string() });
export const replySchema = z.object({
  said: z.string().describe("Your words, out loud."),
  feeling,
  about: z.enum(["fixed", "mentioned", "absent"]),
  proof: z.string(),
  ask: z.object({ topic: z.string(), want: z.string() }).nullable(),
});

export const resources = {
  focusGroup: defineResource({ scope: "user", flowIsolation: false, stateSchema: groupSchema, default: NO_GROUP as z.infer<typeof groupSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { focusGroup: { readonly state: Group } }).focusGroup;
export const readGroup = (ctx: BlockContext): Group => refOf(ctx).state;

export interface Changed {
  readonly group: Group;
  readonly refused?: string;
}
/** Make `edit` on the group as it is now, in one step. A refusal comes back in words. */
export async function change(ctx: BlockContext, edit: Edit, now = Date.now()): Promise<Changed> {
  // Six customers can answer at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() =>
    updateStateWith(refOf(ctx) as never, (held: Group) => {
      try {
        const group = apply(held, edit, now);
        return { state: group, result: { group } } as never;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: held, result: { group: held, refused: error.message } } as never;
      }
    }),
  )) as Changed;
}

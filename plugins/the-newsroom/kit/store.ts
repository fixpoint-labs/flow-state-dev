/** Where the stories live: one record per user, shared by the screens and the teammates' tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, DESKS, type Edit, EMPTY, KIND_IDS, type Newsroom, Refused } from "../ui/rules";

const id = z.string().min(1).max(60);
const desk = z.enum(DESKS);
const story = z.object({
  id,
  kind: z.enum(KIND_IDS),
  tip: z.string(),
  yours: z.object({ headline: z.string(), body: z.string() }).nullable(),
  at: z.number(),
  place: z.enum([...DESKS, "done"]),
  landing: z.number().int(),
  run: z.object({ tries: z.number().int(), at: z.number(), sent: z.object({ flow: z.string(), requestId: z.string() }).nullable() }).nullable(),
  halt: z.object({ by: z.enum(["you", "desk"]), why: z.string() }).nullable(),
  pitch: z.object({ headline: z.string(), angle: z.string(), questions: z.array(z.string()) }).nullable(),
  facts: z.array(z.object({ id, text: z.string(), source: z.string(), check: z.object({ holds: z.boolean(), note: z.string(), says: z.string() }).nullable() })),
  draft: z.object({ headline: z.string(), body: z.string(), by: z.enum(["you", "write", "copy"]) }).nullable(),
  returns: z.array(z.object({ from: z.enum([...DESKS, "you"]), to: desk, about: z.array(z.object({ quote: z.string(), reason: z.string() })), fix: z.string().nullable() })),
  open: z.array(z.object({ desk, text: z.string() })),
});
/** The stories as they are stored. Their type is the rules' `Newsroom`. */
export const newsroomSchema = z.object({ stories: z.array(story), version: z.number() }) satisfies z.ZodType<Newsroom>;

const landing = z.number().int();
const after = z.string().nullable();
/** The edits a screen may send. What a desk does with a story isn't among them: that takes the desk's teammate. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("send"), id, kind: z.enum(KIND_IDS), tip: z.string(), draft: z.string().optional() }),
  z.object({ do: z.literal("take"), id, landing, after }),
  z.object({ do: z.literal("sent"), id, landing, flow: z.string(), requestId: z.string() }),
  z.object({ do: z.literal("stall"), id, landing, after, why: z.string() }),
  z.object({ do: z.literal("stop"), id }),
  z.object({ do: z.literal("resume"), id }),
  z.object({ do: z.literal("change"), id, to: z.enum(["report", "write"]), reason: z.string() }),
  z.object({ do: z.literal("remove"), id }),
]) satisfies z.ZodType<Edit>;

/** What a block that reads or changes the stories declares. */
export const resources = {
  theNewsroom: defineResource({ scope: "user", flowIsolation: false, stateSchema: newsroomSchema, default: EMPTY as z.infer<typeof newsroomSchema> }),
} as const;

// The context a tool gets isn't typed by the resources it declares, so the cast is here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { theNewsroom: { readonly state: Newsroom } }).theNewsroom;

/** The stories as they are now. */
export const readNewsroom = (ctx: BlockContext): Newsroom => refOf(ctx).state;

/** Make `edit` on the stories as they are now, in one step. A refusal comes back in words. */
export async function editNewsroom(ctx: BlockContext, edit: Edit): Promise<{ newsroom: Newsroom; refused?: string }> {
  const change = (now: Newsroom) => {
    try {
      const newsroom = apply(now, edit, Date.now());
      return { state: newsroom, result: { newsroom } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { newsroom: now, refused: error.message } };
    }
  };
  // Teammates and windows can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, change as never))) as { newsroom: Newsroom; refused?: string };
}

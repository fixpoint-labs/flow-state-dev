/** Where the board lives: one record per user, shared by the screen and the teammates' tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Board, type Edit, LONGEST, NO_BOARD, Refused } from "../ui/rules";

const weight = z.enum(["solid", "shaky"]);
const side = z.enum(["for", "against"]);
const id = z.string().min(1).max(40);
const place = z.number().finite();
const doubt = z.object({ by: z.string().max(40), why: z.string().max(LONGEST.why) }).nullable();
const tie = z.object({ id, clue: id, theory: id, side, doubt });

/** The board as it is stored. Its type is the rules' `Board`. */
export const boardSchema = z.object({
  question: z.string(),
  cards: z.array(z.object({ id, kind: z.enum(["theory", "clue"]), text: z.string(), source: z.string(), weight, x: place, y: place, by: z.string(), stood: z.boolean() })),
  ties: z.array(tie),
  version: z.number(),
});

/** The edits the screen may send. Their lengths and limits are the rules' to refuse, in words. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), question: z.string() }),
  z.object({ do: z.literal("clear") }),
  z.object({
    do: z.literal("pin"),
    card: z.object({
      id,
      kind: z.enum(["theory", "clue"]),
      text: z.string(),
      source: z.string().optional(),
      weight: weight.optional(),
      x: place.optional(),
      y: place.optional(),
      by: z.string().max(40).optional(),
      stood: z.boolean().optional(),
    }),
  }),
  z.object({ do: z.literal("change"), id, text: z.string().optional(), source: z.string().optional(), weight: weight.optional() }),
  z.object({ do: z.literal("move"), id, x: place, y: place }),
  z.object({ do: z.literal("unpin"), id, unstood: z.literal(true).optional() }),
  z.object({ do: z.literal("tie"), tie: tie.partial({ doubt: true }) }),
  z.object({ do: z.literal("cut"), id, unstood: z.literal(true).optional() }),
  z.object({ do: z.literal("doubt"), id, doubt }),
]);

/** What a block that reads or changes the board declares. */
export const resources = {
  evidenceBoard: defineResource({ scope: "user", flowIsolation: false, stateSchema: boardSchema, default: NO_BOARD as z.infer<typeof boardSchema> }),
} as const;

// The context a tool gets isn't typed by the resources it declares, so the cast is here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { evidenceBoard: { readonly state: Board } }).evidenceBoard;

/** The board as it is now. */
export const readBoard = (ctx: BlockContext): Board => refOf(ctx).state;

/** Make the edits `plan` asks for on the board as it is now, in one step, all or none. A refusal comes back in words. */
export async function editBoard(ctx: BlockContext, plan: (now: Board) => readonly Edit[]): Promise<{ board: Board; refused?: string }> {
  const write = () =>
    updateStateWith(refOf(ctx) as never, (now: Board) => {
      try {
        const board = apply(now, plan(now));
        return { state: board, result: { board } } as never;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: now, result: { board: now, refused: error.message } } as never;
      }
    });
  // Sleuth, Skeptic and the user can all write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(write)) as { board: Board; refused?: string };
}

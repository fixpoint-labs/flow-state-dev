/** Where the board lives: one record per user, shared by the screens and Analyst's tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Board, type Edit, EMPTY, LONGEST, MOST, Refused } from "../ui/rules";

const id = z.string().min(1).max(60);
const by = z.string().max(40);
const weight = z.enum(["strong", "weak"]);
const side = z.enum(["for", "against", "out"]);
const marks = z.record(id, side);
const doubt = z.object({ by, why: z.string().max(LONGEST.why), kept: z.boolean().optional() }).nullable();
const must = z.object({ quote: z.string().max(LONGEST.quote), source: z.string().max(LONGEST.source) }).nullable();
const at = z.number().int().min(0).max(MOST.evidence);
const day = z.string().regex(/^\d{4}-\d\d-\d\d$/);
const text = (most: number) => z.string().max(most);

const answer = z.object({ id, text: text(LONGEST.answer), by });
const evidence = z.object({ id, text: text(LONGEST.evidence), source: text(LONGEST.source), quote: text(LONGEST.quote), must, weight, by, marks, aside: z.boolean(), doubt });
const reply = z.object({ from: by, text: text(LONGEST.reply) });
const question = z.object({
  id,
  text: text(LONGEST.question),
  answers: z.array(answer).max(MOST.answers),
  evidence: z.array(evidence).max(MOST.evidence),
  decision: z.object({ answer: id, note: text(LONGEST.note), on: day, margin: z.number() }).nullable(),
  reply: reply.nullable(),
});

/** The board as it is stored. Its type is the rules' `Board`. */
export const boardSchema = z.object({ questions: z.array(question), version: z.number() });

/** The edits the screen may send. The lengths of new texts are the rules' to refuse, in words. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("open"), id, text: z.string() }),
  z.object({ do: z.literal("reword"), question: id, text: z.string() }),
  z.object({ do: z.literal("remove"), question: id }),
  z.object({ do: z.literal("restore"), question, at }),
  z.object({ do: z.literal("addAnswer"), question: id, answer: z.object({ id, text: z.string(), by: by.optional() }), marks: marks.optional(), at: at.optional() }),
  z.object({ do: z.literal("changeAnswer"), question: id, id, text: z.string() }),
  z.object({ do: z.literal("dropAnswer"), question: id, id }),
  z.object({
    do: z.literal("addEvidence"),
    question: id,
    evidence: z.object({ id, text: z.string(), source: z.string().optional(), quote: z.string().optional(), must: must.optional(), weight: weight.optional(), by: by.optional(), marks: marks.optional(), aside: z.boolean().optional(), doubt: doubt.optional() }),
    at: at.optional(),
  }),
  z.object({ do: z.literal("changeEvidence"), question: id, id, text: z.string().optional(), source: z.string().optional(), quote: z.string().optional(), weight: weight.optional(), aside: z.boolean().optional(), doubt: doubt.optional() }),
  z.object({ do: z.literal("dropEvidence"), question: id, id }),
  z.object({ do: z.literal("mark"), question: id, evidence: id, answer: id, side: side.nullable() }),
  z.object({ do: z.literal("decide"), question: id, decision: z.object({ answer: id, note: z.string(), on: day, margin: z.number() }).nullable() }),
  z.object({ do: z.literal("bringReply"), question: id, reply: reply.nullable() }),
]);

/** What a block that reads or changes the board declares. */
export const resources = {
  evidenceQuestions: defineResource({ scope: "user", flowIsolation: false, stateSchema: boardSchema, default: EMPTY as z.infer<typeof boardSchema> }),
} as const;

// The context a tool gets isn't typed by the resources it declares, so the cast is here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { evidenceQuestions: { readonly state: Board } }).evidenceQuestions;

/** The board as it is now. */
export const readBoard = (ctx: BlockContext): Board => refOf(ctx).state;

/** Make the edits `plan` wants on the board as it is now, in one step, all or none. A refusal comes back in words. */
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
  // Analyst can work on two questions while the user writes too, and the write alone gives up after three tries.
  return (await retryOnConflict(write)) as { board: Board; refused?: string };
}

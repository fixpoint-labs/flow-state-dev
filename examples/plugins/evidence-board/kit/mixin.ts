/** What Sleuth and Skeptic can do to the board. Neither can cut a string: that is the person's. */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Board, type Edit, freeSpot, freshId, LONGEST, Refused, signed, standings, sum, verdict } from "../ui/rules";
import { editBoard, readBoard, resources } from "./store";

const answer = z.object({ said: z.string() });

/** The teammate whose turn this is, by the name its cards carry. */
const nameOf = (ctx: BlockContext): string => {
  const worker = String((ctx.session?.state as { workerId?: unknown } | undefined)?.workerId ?? "");
  return worker.endsWith("-skeptic") ? "Skeptic" : worker.endsWith("-sleuth") ? "Sleuth" : "A teammate";
};

/** The board as a teammate reads it: every id a tool takes, and every sum. */
export function boardInWords(board: Board): string {
  if (board.question === "") return "The board is empty. No question has been set.";
  const { ranked } = standings(board);
  const clue = (id: string) => board.cards.find((card) => card.id === id);
  const line = (id: string) => {
    const card = clue(id)!;
    return `clue ${card.id} (${card.weight}, from ${card.source || "no source given"}): ${card.text}`;
  };
  const loose = board.cards.filter((card) => card.kind === "clue" && !board.ties.some((tie) => tie.clue === card.id));
  return [
    `Question: ${board.question}`,
    `Now: ${verdict(board)}.`,
    ...ranked.flatMap((one) => [
      `Theory ${one.theory.id}, strength ${signed(one.strength)} (${sum(board, one)})${one.fallen ? ", fallen" : ""}: ${one.theory.text}`,
      ...one.ties.map((tie) => `  string ${tie.id} ${tie.side === "for" ? "supports" : "argues against"}, ${line(tie.clue)}${tie.doubt === null ? "" : ` [doubted by ${tie.doubt.by}: ${tie.doubt.why}]`}`),
    ]),
    ...loose.map((card) => `Not tied: ${line(card.id)}`),
  ].join("\n");
}

const said = async (ctx: BlockContext, plan: (now: Board) => readonly Edit[], done: (board: Board) => string) => {
  const { board, refused } = await editBoard(ctx, plan);
  return { said: refused === undefined ? done(board) : `Not done. ${refused}` };
};

const readEvidenceBoard = handler({
  name: "readEvidenceBoard",
  description: "Read the evidence board: its question, every theory with its strength, and every clue and string with its id. Read it before you change it.",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: boardInWords(readBoard(ctx)) }),
});

const startEvidenceBoard = handler({
  name: "startEvidenceBoard",
  description: "Put a question on the evidence board. Only works while the board is empty.",
  inputSchema: z.object({ question: z.string().describe(`The question, at most ${LONGEST.question} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    said(
      ctx,
      (now) => {
        if (now.question !== "") throw new Refused(`The board is already about: ${now.question}. Only the person can clear it.`);
        return [{ do: "start", question: input.question }];
      },
      () => "The question is on the board.",
    ),
});

const pinTheory = handler({
  name: "pinTheory",
  description: "Pin a theory on the evidence board: one possible answer to its question.",
  inputSchema: z.object({ text: z.string().describe(`The answer as a short statement, at most ${LONGEST.theory} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => {
    const id = freshId("t");
    return said(ctx, () => [{ do: "pin", card: { id, kind: "theory", text: input.text, by: nameOf(ctx) } }], () => `Pinned as theory ${id}.`);
  },
});

const pinEvidence = handler({
  name: "pinEvidence",
  description: "Pin one clue on the evidence board and tie it to the theory it supports or argues against. Only pin what you actually found, with where you found it.",
  inputSchema: z.object({
    text: z.string().describe(`What you found, one fact, at most ${LONGEST.clue} characters.`),
    source: z.string().describe("Where it comes from: the page's full address, or the file's path."),
    weight: z.enum(["solid", "shaky"]).describe("solid: seen first-hand in a source worth trusting. shaky: second-hand, partial or an opinion."),
    theory: z.string().describe("The id of the theory it bears on."),
    side: z.enum(["for", "against"]).describe("for: it supports the theory. against: it argues against it."),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => {
    const id = freshId("c");
    return said(
      ctx,
      (now) => {
        if (input.source.trim() === "") throw new Refused("A clue needs its source.");
        const theory = now.cards.find((card) => card.id === input.theory && card.kind === "theory");
        const spot = freeSpot(now.cards, "clue", theory);
        return [
          { do: "pin", card: { id, kind: "clue", text: input.text, source: input.source, weight: input.weight, by: nameOf(ctx), ...spot } },
          { do: "tie", tie: { id: freshId("s"), clue: id, theory: input.theory, side: input.side } },
        ];
      },
      (board) => `Pinned as clue ${id}. ${verdict(board)}.`,
    );
  },
});

const doubtEvidence = handler({
  name: "doubtEvidence",
  description: "Fray one string on the evidence board: say why the clue may not bear on the theory. The person decides whether to cut it.",
  inputSchema: z.object({ string: z.string().describe("The string's id."), why: z.string().describe(`The reason, one plain sentence, at most ${LONGEST.why} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => said(ctx, () => [{ do: "doubt", id: input.string, doubt: { by: nameOf(ctx), why: input.why } }], () => "The string is frayed, with your reason on it. The person decides whether to cut it."),
});

export const mixin = defineMixin({
  name: "evidenceBoard",
  resources,
  presets: {
    tools: { tools: [readEvidenceBoard, startEvidenceBoard, pinTheory, pinEvidence, doubtEvidence] },
    default: ["tools"],
  },
});

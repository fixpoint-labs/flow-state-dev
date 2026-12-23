// ../../examples/plugins/evidence-board/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../examples/plugins/evidence-board/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../examples/plugins/evidence-board/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";

// ../../examples/plugins/evidence-board/ui/rules.ts
var WIDE = 1e3;
var TALL = 640;
var SIZE = { theory: { w: 216, h: 124 }, clue: { w: 208, h: 124 } };
var MOST = { theory: 5, clue: 16 };
var LONGEST = { question: 140, theory: 90, clue: 160, source: 300, why: 140 };
var COUNTS = { solid: 3, shaky: 1 };
var NO_BOARD = { question: "", cards: [], ties: [], version: 0 };
var Refused = class extends Error {
};
var freshId = (prefix) => prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");
var words = (text, most, what) => {
  const said2 = text.trim().replace(/\s+/g, " ");
  if (said2 === "") throw new Refused(`${what} needs a few words.`);
  if (said2.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said2;
};
var from = (source = "") => source.trim() === "" ? "" : words(source, LONGEST.source, "Where it comes from");
var between = (low, value, high) => Math.min(high, Math.max(low, value));
var onBoard = (kind, x, y) => ({ x: Math.round(between(8, x, WIDE - SIZE[kind].w - 8)), y: Math.round(between(8, y, TALL - SIZE[kind].h - 8)) });
var cardOf = (board, id2, kind) => {
  const card = board.cards.find((one) => one.id === id2);
  if (card === void 0 || kind !== void 0 && card.kind !== kind) throw new Refused(`That ${kind ?? "card"} isn't on the board any more.`);
  return card;
};
var tieOf = (board, id2) => {
  const tie2 = board.ties.find((one) => one.id === id2);
  if (tie2 === void 0) throw new Refused("That string is already cut.");
  return tie2;
};
function freeSpot(cards, kind, near) {
  const { w, h } = SIZE[kind];
  const across = [120, 664, 392][cards.filter((card) => card.kind === "theory").length] ?? 392;
  let best = { x: 8, y: 8, cost: Infinity };
  for (let y = 24; y <= TALL - h - 16; y += 24) {
    for (let x = 16; x <= WIDE - w - 16; x += 24) {
      const covered = cards.reduce((sum2, card) => {
        const size = SIZE[card.kind];
        return sum2 + Math.max(0, Math.min(x + w, card.x + size.w) + 14 - Math.max(x, card.x)) * Math.max(0, Math.min(y + h, card.y + size.h) + 14 - Math.max(y, card.y));
      }, 0);
      const wanted = kind === "theory" ? { x: across, y: 48 } : near === void 0 ? { x: 402, y: TALL - h } : { x: near.x + (SIZE.theory.w - w) / 2, y: near.y + 250 };
      const cost = covered * 10 + Math.hypot(x - wanted.x, y - wanted.y);
      if (cost < best.cost) best = { x, y, cost };
    }
  }
  return onBoard(kind, best.x, best.y);
}
var unstood = (cards, theories) => cards.map((card) => theories.includes(card.id) ? { ...card, stood: false } : card);
function changed(board, edit2) {
  if (edit2.do === "start") {
    if (board.question !== "") throw new Refused(`The board is already about \u201C${board.question}\u201D. Clear it first.`);
    return { question: words(edit2.question, LONGEST.question, "The question"), cards: [], ties: [] };
  }
  if (edit2.do === "clear") return NO_BOARD;
  if (board.question === "") throw new Refused("There is no question on the board yet.");
  switch (edit2.do) {
    case "pin": {
      const { card } = edit2;
      if (board.cards.some((one) => one.id === card.id)) return board;
      if (board.cards.filter((one) => one.kind === card.kind).length >= MOST[card.kind]) {
        throw new Refused(card.kind === "theory" ? `The board holds ${MOST.theory} theories. Take one down first.` : `The board holds ${MOST.clue} clues. Take one down first.`);
      }
      const spot = card.x === void 0 || card.y === void 0 ? freeSpot(board.cards, card.kind) : onBoard(card.kind, card.x, card.y);
      const pinned = {
        id: card.id,
        kind: card.kind,
        text: words(card.text, LONGEST[card.kind], card.kind === "theory" ? "A theory" : "A clue"),
        source: card.kind === "theory" ? "" : from(card.source),
        weight: card.weight ?? "shaky",
        by: card.by ?? "You",
        stood: card.stood ?? false,
        ...spot
      };
      return { ...board, cards: [...board.cards, pinned] };
    }
    case "change": {
      const card = cardOf(board, edit2.id);
      const next = {
        ...card,
        ...edit2.text === void 0 ? {} : { text: words(edit2.text, LONGEST[card.kind], card.kind === "theory" ? "A theory" : "A clue") },
        ...edit2.source === void 0 ? {} : { source: from(edit2.source) },
        ...edit2.weight === void 0 ? {} : { weight: edit2.weight }
      };
      return { ...board, cards: board.cards.map((one) => one === card ? next : one) };
    }
    case "move": {
      const card = cardOf(board, edit2.id);
      return { ...board, cards: [...board.cards.filter((one) => one !== card), { ...card, ...onBoard(card.kind, edit2.x, edit2.y) }] };
    }
    case "unpin": {
      const card = cardOf(board, edit2.id);
      const held = edit2.unstood ? board.ties.filter((tie2) => tie2.clue === card.id).map((tie2) => tie2.theory) : [];
      return { ...board, cards: unstood(board.cards, held).filter((one) => one.id !== card.id), ties: board.ties.filter((tie2) => tie2.clue !== card.id && tie2.theory !== card.id) };
    }
    case "tie": {
      const { tie: tie2 } = edit2;
      cardOf(board, tie2.clue, "clue");
      cardOf(board, tie2.theory, "theory");
      const others = board.ties.filter((one) => one.id !== tie2.id && !(one.clue === tie2.clue && one.theory === tie2.theory));
      return { ...board, ties: [...others, { id: tie2.id, clue: tie2.clue, theory: tie2.theory, side: tie2.side, doubt: tie2.doubt ?? null }] };
    }
    case "cut": {
      const tie2 = tieOf(board, edit2.id);
      return { ...board, cards: edit2.unstood ? unstood(board.cards, [tie2.theory]) : board.cards, ties: board.ties.filter((one) => one !== tie2) };
    }
    case "doubt": {
      const tie2 = tieOf(board, edit2.id);
      const doubt2 = edit2.doubt === null ? null : { by: edit2.doubt.by, why: words(edit2.doubt.why, LONGEST.why, "A doubt") };
      return { ...board, ties: board.ties.map((one) => one === tie2 ? { ...tie2, doubt: doubt2 } : one) };
    }
  }
}
function apply(board, edits) {
  let next = board;
  for (const edit2 of edits) {
    const after = { ...changed(next, edit2), version: board.version + 1 };
    next = { ...after, cards: after.cards.map((card) => card.kind === "theory" && !card.stood && strengthOf(after, card.id) > 0 ? { ...card, stood: true } : card) };
  }
  return next;
}
function pull(board, tie2) {
  const clue = board.cards.find((card) => card.id === tie2.clue);
  return clue === void 0 ? 0 : COUNTS[clue.weight] * (tie2.side === "for" ? 1 : -1);
}
var strengthOf = (board, theory) => board.ties.reduce((sum2, tie2) => tie2.theory === theory ? sum2 + pull(board, tie2) : sum2, 0);
function standings(board) {
  const ranked = board.cards.filter((card) => card.kind === "theory").map((theory) => {
    const ties = board.ties.filter((tie2) => tie2.theory === theory.id);
    const strength = strengthOf(board, theory.id);
    return { theory, strength, ties, fallen: strength <= 0 && (theory.stood || ties.length > 0) };
  }).sort((a, b) => b.strength - a.strength || (a.theory.id < b.theory.id ? -1 : 1));
  const [first, second] = ranked;
  const tied = first !== void 0 && second !== void 0 && first.strength > 0 && first.strength === second.strength;
  return { ranked, leader: first !== void 0 && first.strength > 0 && !tied ? first.theory : null, tied };
}
function verdict(board) {
  const { ranked, leader, tied } = standings(board);
  if (ranked.length === 0) return "No theories yet";
  if (tied) return "Too close to call";
  if (leader === null) return "Nothing holds up yet";
  return ranked[1] !== void 0 && ranked[1].strength > 0 ? `\u201C${leader.text}\u201D leads, ${ranked[0].strength} to ${ranked[1].strength}` : `\u201C${leader.text}\u201D leads`;
}
function sum(board, standing) {
  const parts = standing.ties.map((tie2) => pull(board, tie2)).sort((a, b) => b - a);
  if (parts.length === 0) return "No clues";
  if (parts.length === 1) return signed(parts[0]);
  return `${parts.map((part, at) => at === 0 ? signed(part) : `${part < 0 ? "\u2212" : "+"} ${Math.abs(part)}`).join(" ")} = ${signed(standing.strength)}`;
}
var signed = (value) => value < 0 ? `\u2212${-value}` : String(value);

// ../../examples/plugins/evidence-board/kit/store.ts
var weight = z.enum(["solid", "shaky"]);
var side = z.enum(["for", "against"]);
var id = z.string().min(1).max(40);
var place = z.number().finite();
var doubt = z.object({ by: z.string().max(40), why: z.string().max(LONGEST.why) }).nullable();
var tie = z.object({ id, clue: id, theory: id, side, doubt });
var boardSchema = z.object({
  question: z.string(),
  cards: z.array(z.object({ id, kind: z.enum(["theory", "clue"]), text: z.string(), source: z.string(), weight, x: place, y: place, by: z.string(), stood: z.boolean() })),
  ties: z.array(tie),
  version: z.number()
});
var editSchema = z.discriminatedUnion("do", [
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
      stood: z.boolean().optional()
    })
  }),
  z.object({ do: z.literal("change"), id, text: z.string().optional(), source: z.string().optional(), weight: weight.optional() }),
  z.object({ do: z.literal("move"), id, x: place, y: place }),
  z.object({ do: z.literal("unpin"), id, unstood: z.literal(true).optional() }),
  z.object({ do: z.literal("tie"), tie: tie.partial({ doubt: true }) }),
  z.object({ do: z.literal("cut"), id, unstood: z.literal(true).optional() }),
  z.object({ do: z.literal("doubt"), id, doubt })
]);
var resources = {
  evidenceBoard: defineResource({ scope: "user", flowIsolation: false, stateSchema: boardSchema, default: NO_BOARD })
};
var refOf = (ctx) => ctx.resources.evidenceBoard;
var readBoard = (ctx) => refOf(ctx).state;
async function editBoard(ctx, plan) {
  return await updateStateWith(refOf(ctx), (now) => {
    try {
      const board = apply(now, plan(now));
      return { state: board, result: { board } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { board: now, refused: error.message } };
    }
  });
}

// ../../examples/plugins/evidence-board/kit/flow.ts
var editInput = z2.object({ edits: z2.array(editSchema).min(1).max(60) });
var edit = handler({
  name: "edit",
  inputSchema: editInput,
  // The board after the edit, so the window that made it needn't wait for its next read.
  outputSchema: z2.object({ board: boardSchema, refused: z2.string().optional() }),
  resources,
  execute: async (input, ctx) => await editBoard(ctx, () => input.edits)
});
var show = defineView({
  scope: "user",
  description: "The evidence board: its question, cards and strings.",
  block: handler({ name: "show", inputSchema: z2.object({}), outputSchema: boardSchema, resources, execute: (_input, ctx) => readBoard(ctx) })
});
var createFlow = () => defineFlow({ kind: "evidence-board", actions: { edit: { inputSchema: editInput, block: edit } }, views: { show } })({ id: "evidence-board" });

// ../../examples/plugins/evidence-board/kit/mixin.ts
import { defineMixin, handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";
var answer = z3.object({ said: z3.string() });
var nameOf = (ctx) => {
  const worker = String(ctx.session?.state?.workerId ?? "");
  return worker.endsWith("-skeptic") ? "Skeptic" : worker.endsWith("-sleuth") ? "Sleuth" : "A teammate";
};
function boardInWords(board) {
  if (board.question === "") return "The board is empty. No question has been set.";
  const { ranked } = standings(board);
  const clue = (id2) => board.cards.find((card) => card.id === id2);
  const line = (id2) => {
    const card = clue(id2);
    return `clue ${card.id} (${card.weight}, from ${card.source || "no source given"}): ${card.text}`;
  };
  const loose = board.cards.filter((card) => card.kind === "clue" && !board.ties.some((tie2) => tie2.clue === card.id));
  return [
    `Question: ${board.question}`,
    `Now: ${verdict(board)}.`,
    ...ranked.flatMap((one) => [
      `Theory ${one.theory.id}, strength ${signed(one.strength)} (${sum(board, one)})${one.fallen ? ", fallen" : ""}: ${one.theory.text}`,
      ...one.ties.map((tie2) => `  string ${tie2.id} ${tie2.side === "for" ? "supports" : "argues against"}, ${line(tie2.clue)}${tie2.doubt === null ? "" : ` [doubted by ${tie2.doubt.by}: ${tie2.doubt.why}]`}`)
    ]),
    ...loose.map((card) => `Not tied: ${line(card.id)}`)
  ].join("\n");
}
var said = async (ctx, plan, done) => {
  const { board, refused } = await editBoard(ctx, plan);
  return { said: refused === void 0 ? done(board) : `Not done. ${refused}` };
};
var readEvidenceBoard = handler2({
  name: "readEvidenceBoard",
  description: "Read the evidence board: its question, every theory with its strength, and every clue and string with its id. Read it before you change it.",
  inputSchema: z3.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => ({ said: boardInWords(readBoard(ctx)) })
});
var startEvidenceBoard = handler2({
  name: "startEvidenceBoard",
  description: "Put a question on the evidence board. Only works while the board is empty.",
  inputSchema: z3.object({ question: z3.string().describe(`The question, at most ${LONGEST.question} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => said(
    ctx,
    () => [{ do: "start", question: input.question }],
    () => "The question is on the board."
  )
});
var pinTheory = handler2({
  name: "pinTheory",
  description: "Pin a theory on the evidence board: one possible answer to its question.",
  inputSchema: z3.object({ text: z3.string().describe(`The answer as a short statement, at most ${LONGEST.theory} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => {
    const id2 = freshId("t");
    return said(ctx, () => [{ do: "pin", card: { id: id2, kind: "theory", text: input.text, by: nameOf(ctx) } }], () => `Pinned as theory ${id2}.`);
  }
});
var pinEvidence = handler2({
  name: "pinEvidence",
  description: "Pin one clue on the evidence board and tie it to the theory it supports or argues against. Only pin what you actually found, with where you found it.",
  inputSchema: z3.object({
    text: z3.string().describe(`What you found, one fact, at most ${LONGEST.clue} characters.`),
    source: z3.string().describe("Where it comes from: the page's full address, or the file's path."),
    weight: z3.enum(["solid", "shaky"]).describe("solid: seen first-hand in a source worth trusting. shaky: second-hand, partial or an opinion."),
    theory: z3.string().describe("The id of the theory it bears on."),
    side: z3.enum(["for", "against"]).describe("for: it supports the theory. against: it argues against it.")
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => {
    const id2 = freshId("c");
    return said(
      ctx,
      (now) => {
        if (input.source.trim() === "") throw new Refused("A clue needs its source.");
        const theory = now.cards.find((card) => card.id === input.theory && card.kind === "theory");
        const spot = freeSpot(now.cards, "clue", theory);
        return [
          { do: "pin", card: { id: id2, kind: "clue", text: input.text, source: input.source, weight: input.weight, by: nameOf(ctx), ...spot } },
          { do: "tie", tie: { id: freshId("s"), clue: id2, theory: input.theory, side: input.side } }
        ];
      },
      (board) => `Pinned as clue ${id2}. ${verdict(board)}.`
    );
  }
});
var doubtEvidence = handler2({
  name: "doubtEvidence",
  description: "Fray one string on the evidence board: say why the clue may not bear on the theory. The person decides whether to cut it.",
  inputSchema: z3.object({ string: z3.string().describe("The string's id."), why: z3.string().describe(`The reason, one plain sentence, at most ${LONGEST.why} characters.`) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => said(ctx, () => [{ do: "doubt", id: input.string, doubt: { by: nameOf(ctx), why: input.why } }], () => "The string is frayed, with your reason on it. The person decides whether to cut it.")
});
var mixin = defineMixin({
  name: "evidenceBoard",
  resources,
  presets: {
    tools: { tools: [readEvidenceBoard, startEvidenceBoard, pinTheory, pinEvidence, doubtEvidence] },
    default: ["tools"]
  }
});

// ../../examples/plugins/evidence-board/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: { sectionItems: "teammates.sectionItems", sheets: "teammates.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "evidence-board",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [mixin],
    // An item of Teammates' own Team section: one row, no heading of its own.
    [TEAMMATES.slots.sectionItems]: { "workers/evidence-board": { opens: "evidence-board/board", entry: ui("launch.tsx") } },
    [TEAMMATES.slots.sheets]: { "evidence-board/board": { title: "Evidence Board", entry: ui("board-sheet.tsx") } }
  }),
  install: () => ({ flows: [createFlow()] })
});
export {
  index_default as default
};

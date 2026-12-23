/**
 * The rules of the board: what it holds, what each edit does, and which theory stands.
 *
 * Pure, and shared: the screen applies an edit here before the server answers, and the server
 * (`kit/`) applies the same edit here to the stored board. It lives in `ui/` because a screen
 * can't import from `kit/`.
 */
export type Weight = "solid" | "shaky";
export type Side = "for" | "against";

export interface Card {
  readonly id: string;
  readonly kind: "theory" | "clue";
  readonly text: string;
  /** Where a clue comes from: an address or a few words. Empty for a theory. */
  readonly source: string;
  readonly weight: Weight;
  /** The top left corner, on a board {@link WIDE} by {@link TALL}. */
  readonly x: number;
  readonly y: number;
  /** Who pinned it: "You" or a teammate's name. */
  readonly by: string;
  /** Something has held this theory up. Its strings can't say so once they are cut, and it is what tells one that fell from one nobody has worked on. */
  readonly stood: boolean;
}
export interface Tie {
  readonly id: string;
  readonly clue: string;
  readonly theory: string;
  readonly side: Side;
  /** Why somebody doubts this string. It is drawn frayed. */
  readonly doubt: { readonly by: string; readonly why: string } | null;
}
export interface Board {
  /** Empty until a board is started. */
  readonly question: string;
  readonly cards: readonly Card[];
  readonly ties: readonly Tie[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

/** The board's own size. The screen scales it to fit. */
export const WIDE = 1000;
export const TALL = 640;
/** How large each kind of card is on it. */
export const SIZE = { theory: { w: 216, h: 124 }, clue: { w: 208, h: 124 } } as const;
/** How many of each card a board holds. */
export const MOST = { theory: 5, clue: 16 } as const;
/** How long each text may be, in characters. */
export const LONGEST = { question: 140, theory: 90, clue: 160, source: 300, why: 140 } as const;
/** What a clue adds to a theory it supports, or takes from one it argues against. */
export const COUNTS: Readonly<Record<Weight, number>> = { solid: 3, shaky: 1 };
/** Before a board is started, and after it is cleared. */
export const NO_BOARD: Board = { question: "", cards: [], ties: [], version: 0 };

/** A card to pin. What it leaves out, the rules fill in. */
export type NewCard = Pick<Card, "id" | "kind" | "text"> & Partial<Pick<Card, "source" | "weight" | "x" | "y" | "by" | "stood">>;
/** A string to tie, sound unless it says otherwise. */
export type NewTie = Pick<Tie, "id" | "clue" | "theory" | "side"> & Partial<Pick<Tie, "doubt">>;
/** One change to the board. {@link apply} says what each does. */
export type Edit =
  | { readonly do: "start"; readonly question: string }
  | { readonly do: "clear" }
  | { readonly do: "pin"; readonly card: NewCard }
  | { readonly do: "change"; readonly id: string; readonly text?: string; readonly source?: string; readonly weight?: Weight }
  | { readonly do: "move"; readonly id: string; readonly x: number; readonly y: number }
  | { readonly do: "unpin"; readonly id: string; readonly unstood?: true }
  | { readonly do: "tie"; readonly tie: NewTie }
  /** `unstood` takes back a string just tied to a theory that nothing had held up before: see {@link before}. */
  | { readonly do: "cut"; readonly id: string; readonly unstood?: true }
  | { readonly do: "doubt"; readonly id: string; readonly doubt: Tie["doubt"] };

/** An edit the board refuses, in words for the person or the teammate that made it. */
export class Refused extends Error {}

/** A short new id. `randomUUID` is missing on a page served over plain HTTP. */
export const freshId = (prefix: string): string => prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const words = (text: string, most: number, what: string): string => {
  const said = text.trim().replace(/\s+/g, " ");
  if (said === "") throw new Refused(`${what} needs a few words.`);
  if (said.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said;
};
const from = (source = ""): string => (source.trim() === "" ? "" : words(source, LONGEST.source, "Where it comes from"));
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));
const onBoard = (kind: Card["kind"], x: number, y: number) => ({ x: Math.round(between(8, x, WIDE - SIZE[kind].w - 8)), y: Math.round(between(8, y, TALL - SIZE[kind].h - 8)) });

const cardOf = (board: Board, id: string, kind?: Card["kind"]): Card => {
  const card = board.cards.find((one) => one.id === id);
  if (card === undefined || (kind !== undefined && card.kind !== kind)) throw new Refused(`That ${kind ?? "card"} isn't on the board any more.`);
  return card;
};
const tieOf = (board: Board, id: string): Tie => {
  const tie = board.ties.find((one) => one.id === id);
  if (tie === undefined) throw new Refused("That string is already cut.");
  return tie;
};

/** The emptiest place for a new card, close to `near` when it is given. */
export function freeSpot(cards: readonly Card[], kind: Card["kind"], near?: Card): { x: number; y: number } {
  const { w, h } = SIZE[kind];
  // Theories sit across the top, the first two well apart. A clue hangs below, near its theory.
  const across = [120, 664, 392][cards.filter((card) => card.kind === "theory").length] ?? 392;
  let best = { x: 8, y: 8, cost: Infinity };
  for (let y = 24; y <= TALL - h - 16; y += 24) {
    for (let x = 16; x <= WIDE - w - 16; x += 24) {
      const covered = cards.reduce((sum, card) => {
        const size = SIZE[card.kind];
        return sum + Math.max(0, Math.min(x + w, card.x + size.w) + 14 - Math.max(x, card.x)) * Math.max(0, Math.min(y + h, card.y + size.h) + 14 - Math.max(y, card.y));
      }, 0);
      const wanted = kind === "theory" ? { x: across, y: 48 } : near === undefined ? { x: 402, y: TALL - h } : { x: near.x + (SIZE.theory.w - w) / 2, y: near.y + 250 };
      const cost = covered * 10 + Math.hypot(x - wanted.x, y - wanted.y);
      if (cost < best.cost) best = { x, y, cost };
    }
  }
  return onBoard(kind, best.x, best.y);
}

/** What the edit that takes back a string to `theory` adds, so that the theory's past is what it was: one that had already stood, or fallen, stays so. */
export const before = (theory: Card | undefined): { readonly unstood?: true } => (theory === undefined || theory.stood ? {} : { unstood: true });
/** `cards` with `theories` as if nothing had held them up yet. {@link apply} marks again those something still does. */
const unstood = (cards: readonly Card[], theories: readonly string[]) => cards.map((card) => (theories.includes(card.id) ? { ...card, stood: false } : card));

function changed(board: Board, edit: Edit): Omit<Board, "version"> {
  if (edit.do === "start") {
    // Another window, or a teammate, may have started one meanwhile.
    if (board.question !== "") throw new Refused(`The board is already about “${board.question}”. Clear it first.`);
    return { question: words(edit.question, LONGEST.question, "The question"), cards: [], ties: [] };
  }
  if (edit.do === "clear") return NO_BOARD;
  if (board.question === "") throw new Refused("There is no question on the board yet.");
  switch (edit.do) {
    case "pin": {
      const { card } = edit;
      if (board.cards.some((one) => one.id === card.id)) return board;
      if (board.cards.filter((one) => one.kind === card.kind).length >= MOST[card.kind]) {
        throw new Refused(card.kind === "theory" ? `The board holds ${MOST.theory} theories. Take one down first.` : `The board holds ${MOST.clue} clues. Take one down first.`);
      }
      const spot = card.x === undefined || card.y === undefined ? freeSpot(board.cards, card.kind) : onBoard(card.kind, card.x, card.y);
      const pinned: Card = {
        id: card.id,
        kind: card.kind,
        text: words(card.text, LONGEST[card.kind], card.kind === "theory" ? "A theory" : "A clue"),
        source: card.kind === "theory" ? "" : from(card.source),
        weight: card.weight ?? "shaky",
        by: card.by ?? "You",
        stood: card.stood ?? false,
        ...spot,
      };
      return { ...board, cards: [...board.cards, pinned] };
    }
    case "change": {
      const card = cardOf(board, edit.id);
      const next: Card = {
        ...card,
        ...(edit.text === undefined ? {} : { text: words(edit.text, LONGEST[card.kind], card.kind === "theory" ? "A theory" : "A clue") }),
        ...(edit.source === undefined ? {} : { source: from(edit.source) }),
        ...(edit.weight === undefined ? {} : { weight: edit.weight }),
      };
      return { ...board, cards: board.cards.map((one) => (one === card ? next : one)) };
    }
    case "move": {
      const card = cardOf(board, edit.id);
      // The card last moved lies on top.
      return { ...board, cards: [...board.cards.filter((one) => one !== card), { ...card, ...onBoard(card.kind, edit.x, edit.y) }] };
    }
    case "unpin": {
      const card = cardOf(board, edit.id);
      const held = edit.unstood ? board.ties.filter((tie) => tie.clue === card.id).map((tie) => tie.theory) : [];
      return { ...board, cards: unstood(board.cards, held).filter((one) => one.id !== card.id), ties: board.ties.filter((tie) => tie.clue !== card.id && tie.theory !== card.id) };
    }
    case "tie": {
      const { tie } = edit;
      cardOf(board, tie.clue, "clue");
      cardOf(board, tie.theory, "theory");
      // One string between a clue and a theory: tying again changes its side.
      const others = board.ties.filter((one) => one.id !== tie.id && !(one.clue === tie.clue && one.theory === tie.theory));
      return { ...board, ties: [...others, { id: tie.id, clue: tie.clue, theory: tie.theory, side: tie.side, doubt: tie.doubt ?? null }] };
    }
    case "cut": {
      const tie = tieOf(board, edit.id);
      return { ...board, cards: edit.unstood ? unstood(board.cards, [tie.theory]) : board.cards, ties: board.ties.filter((one) => one !== tie) };
    }
    case "doubt": {
      const tie = tieOf(board, edit.id);
      const doubt = edit.doubt === null ? null : { by: edit.doubt.by, why: words(edit.doubt.why, LONGEST.why, "A doubt") };
      return { ...board, ties: board.ties.map((one) => (one === tie ? { ...tie, doubt } : one)) };
    }
  }
}

/** The board after `edits`, all of them or none. Throws {@link Refused}. */
export function apply(board: Board, edits: readonly Edit[]): Board {
  let next = board;
  for (const edit of edits) {
    const after = { ...changed(next, edit), version: board.version + 1 };
    next = { ...after, cards: after.cards.map((card) => (card.kind === "theory" && !card.stood && strengthOf(after, card.id) > 0 ? { ...card, stood: true } : card)) };
  }
  return next;
}

/** What one string adds to its theory, or takes from it. */
export function pull(board: Pick<Board, "cards">, tie: Tie): number {
  const clue = board.cards.find((card) => card.id === tie.clue);
  return clue === undefined ? 0 : COUNTS[clue.weight] * (tie.side === "for" ? 1 : -1);
}
/** The sum of a theory's strings. */
export const strengthOf = (board: Pick<Board, "cards" | "ties">, theory: string): number => board.ties.reduce((sum, tie) => (tie.theory === theory ? sum + pull(board, tie) : sum), 0);

/** How one theory stands. */
export interface Standing {
  readonly theory: Card;
  readonly strength: number;
  readonly ties: readonly Tie[];
  /** It had something behind it, or has something against it, and nothing holds it up. */
  readonly fallen: boolean;
}

/** The theories, strongest first, and the one that leads: the only highest one, when it is above zero. */
export function standings(board: Board): { readonly ranked: readonly Standing[]; readonly leader: Card | null; readonly tied: boolean } {
  const ranked = board.cards
    .filter((card) => card.kind === "theory")
    .map((theory) => {
      const ties = board.ties.filter((tie) => tie.theory === theory.id);
      const strength = strengthOf(board, theory.id);
      return { theory, strength, ties, fallen: strength <= 0 && (theory.stood || ties.length > 0) };
    })
    // Ids settle equal strengths, so a card that is moved doesn't change the list.
    .sort((a, b) => b.strength - a.strength || (a.theory.id < b.theory.id ? -1 : 1));
  const [first, second] = ranked;
  const tied = first !== undefined && second !== undefined && first.strength > 0 && first.strength === second.strength;
  return { ranked, leader: first !== undefined && first.strength > 0 && !tied ? first.theory : null, tied };
}

/** Who leads, in one line. */
export function verdict(board: Board): string {
  const { ranked, leader, tied } = standings(board);
  if (ranked.length === 0) return "No theories yet";
  if (tied) return "Too close to call";
  if (leader === null) return "Nothing holds up yet";
  return ranked[1] !== undefined && ranked[1].strength > 0 ? `“${leader.text}” leads, ${ranked[0]!.strength} to ${ranked[1].strength}` : `“${leader.text}” leads`;
}

/** The theories that stood before and don't after, in words. Empty when none fell. */
export function fallen(before: Board, after: Board): string {
  const was = standings(before);
  return standings(after)
    .ranked.filter((one) => one.fallen && was.ranked.some((old) => old.theory.id === one.theory.id && old.strength > 0))
    .map((one) => `“${one.theory.text}” fell.`)
    .join(" ");
}

/** What cutting string `id` would do, in a few words. */
export function forecast(board: Board, id: string): string {
  const tie = tieOf(board, id);
  const after = apply(board, [{ do: "cut", id }]);
  const was = standings(board);
  const now = standings(after);
  const said = [fallen(board, after).replaceAll(" fell.", " falls.")].filter(Boolean);
  if (now.leader?.id !== was.leader?.id) {
    if (now.leader !== null) said.push(`“${now.leader.text}” leads.`);
    else said.push(now.tied ? "Too close to call." : "Nothing leads.");
  }
  if (said.length > 0) return said.join(" ");
  return `${signed(strengthOf(board, tie.theory))} becomes ${signed(strengthOf(after, tie.theory))}.${now.leader === null ? "" : " The leader stays."}`;
}

/** A theory's sum as it is added up: "3 + 1 − 1 = 3". */
export function sum(board: Board, standing: Standing): string {
  const parts = standing.ties.map((tie) => pull(board, tie)).sort((a, b) => b - a);
  if (parts.length === 0) return "No clues";
  if (parts.length === 1) return signed(parts[0]!);
  return `${parts.map((part, at) => (at === 0 ? signed(part) : `${part < 0 ? "−" : "+"} ${Math.abs(part)}`)).join(" ")} = ${signed(standing.strength)}`;
}
export const signed = (value: number): string => (value < 0 ? `−${-value}` : String(value));

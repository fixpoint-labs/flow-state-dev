/**
 * The rules of the board: what a question holds, what each edit does, which answer the evidence
 * favors, and what that depends on.
 *
 * Pure, and shared: the screen applies an edit here before the server answers, and the server
 * (`kit/`) applies the same edit here to what is stored. It lives in `ui/` because a screen can't
 * import from `kit/`.
 */
export type Weight = "strong" | "weak";
/** `out`: it can't be that answer, whatever else speaks for it. */
export type Side = "for" | "against" | "out";

/** One possible answer to a question. */
export interface Answer {
  readonly id: string;
  readonly text: string;
  /** Who added it: "You" or the teammate's name. */
  readonly by: string;
}
export interface Evidence {
  readonly id: string;
  /** One fact. */
  readonly text: string;
  /** Where it comes from: an address, a path or a few words. Empty when nobody said. */
  readonly source: string;
  /** The source's own words. A teammate's were found there, or this is empty. */
  readonly quote: string;
  /** The requirement an answer breaks, in the words and place it was found, when this rules one out for that. */
  readonly must: { readonly quote: string; readonly source: string } | null;
  readonly weight: Weight;
  readonly by: string;
  /** What it does to each answer, by the answer's id. One it says nothing about is left out. */
  readonly marks: Readonly<Record<string, Side>>;
  /** Kept on the board, but not counted. */
  readonly aside: boolean;
  /** Why somebody thinks it shouldn't count. `kept`: the user read that, and counts it all the same. */
  readonly doubt: { readonly by: string; readonly why: string; readonly kept?: boolean } | null;
}
/** What the user settled on, and how it stood that day, so that a later change of the evidence can be told. */
export interface Decision {
  readonly answer: string;
  readonly note: string;
  /** The day, as `2026-12-23`. */
  readonly on: string;
  /** By how much it led in what the user saw: above zero when the evidence favored it, zero when nothing did. */
  readonly margin: number;
}
export interface Question {
  readonly id: string;
  readonly text: string;
  readonly answers: readonly Answer[];
  readonly evidence: readonly Evidence[];
  readonly decision: Decision | null;
  /** A teammate's reply that Analyst is to check, as it was written. */
  readonly reply: { readonly from: string; readonly text: string } | null;
}
export interface Board {
  /** The newest first. */
  readonly questions: readonly Question[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

/** How many of each the board holds. */
export const MOST = { questions: 20, answers: 5, evidence: 30 } as const;
/** How long each text may be, in characters. */
export const LONGEST = { question: 160, answer: 100, evidence: 240, source: 2_000, quote: 2_500, why: 160, note: 600, reply: 6_000 } as const;
/** What a piece of evidence adds to an answer it supports, or takes from one it argues against. */
export const COUNTS: Readonly<Record<Weight, number>> = { strong: 3, weak: 1 };
export const EMPTY: Board = { questions: [], version: 0 };

/** Evidence to add. What it leaves out, the rules fill in. */
export type NewEvidence = Pick<Evidence, "id" | "text"> & Partial<Evidence>;
/** One change. {@link apply} says what each does. `at` puts something back where it was. */
export type Edit =
  | { readonly do: "open"; readonly id: string; readonly text: string }
  | { readonly do: "reword"; readonly question: string; readonly text: string }
  | { readonly do: "remove"; readonly question: string }
  | { readonly do: "restore"; readonly question: Question; readonly at: number }
  | { readonly do: "addAnswer"; readonly question: string; readonly answer: Pick<Answer, "id" | "text"> & Partial<Answer>; readonly marks?: Readonly<Record<string, Side>>; readonly at?: number }
  | { readonly do: "changeAnswer"; readonly question: string; readonly id: string; readonly text: string }
  | { readonly do: "dropAnswer"; readonly question: string; readonly id: string }
  | { readonly do: "addEvidence"; readonly question: string; readonly evidence: NewEvidence; readonly at?: number }
  | ({ readonly do: "changeEvidence"; readonly question: string; readonly id: string } & Partial<Pick<Evidence, "text" | "source" | "quote" | "weight" | "aside" | "doubt">>)
  | { readonly do: "dropEvidence"; readonly question: string; readonly id: string }
  | { readonly do: "mark"; readonly question: string; readonly evidence: string; readonly answer: string; readonly side: Side | null }
  | { readonly do: "decide"; readonly question: string; readonly decision: Decision | null }
  | { readonly do: "bringReply"; readonly question: string; readonly reply: Question["reply"] };

/** An edit the board refuses, in words for the user or the teammate that made it. */
export class Refused extends Error {}

/** A short new id. `randomUUID` is missing on a page served over plain HTTP. */
export const freshId = (prefix: string): string => prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");

/** `text` on one line, or a refusal when it says nothing or too much. It goes into a teammate's prompt, so a line break can't start a line of its own there. */
const words = (text: string, most: number, what: string): string => {
  const said = text.trim().replace(/\s+/g, " ");
  if (said === "") throw new Refused(`${what} needs a few words.`);
  if (said.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said;
};
const optional = (text: string, most: number, what: string): string => (text.trim() === "" ? "" : words(text, most, what));
/** A source's words, which keep their lines. */
const byLine = (quote: string): string => quote.split("\n").map((line) => optional(line, LONGEST.quote, "The quote")).join("\n");
const put = <T>(list: readonly T[], one: T, at = list.length): readonly T[] => [...list.slice(0, at), one, ...list.slice(at)];
const found = <T extends { readonly id: string }>(list: readonly T[], id: string, what: string): T => {
  const one = list.find((entry) => entry.id === id);
  if (one === undefined) throw new Refused(`That ${what} isn't on the board any more.`);
  return one;
};
const without = (marks: Evidence["marks"], answer: string): Evidence["marks"] => Object.fromEntries(Object.entries(marks).filter(([id]) => id !== answer));

type WithinQuestion = Exclude<Edit, { readonly do: "open" | "remove" | "restore" }>;
function changed(question: Question, edit: WithinQuestion): Question {
  const { answers, evidence } = question;
  switch (edit.do) {
    case "reword":
      return { ...question, text: words(edit.text, LONGEST.question, "The question") };
    case "addAnswer": {
      const { id, text, by = "You" } = edit.answer;
      if (answers.some((one) => one.id === id)) return question;
      if (answers.length >= MOST.answers) throw new Refused(`A question holds ${MOST.answers} answers. Remove one first.`);
      const { marks = {} } = edit;
      return {
        ...question,
        answers: put(answers, { id, text: words(text, LONGEST.answer, "An answer"), by }, edit.at),
        evidence: evidence.map((one) => (marks[one.id] === undefined ? one : { ...one, marks: { ...one.marks, [id]: marks[one.id]! } })),
      };
    }
    case "changeAnswer": {
      const answer = found(answers, edit.id, "answer");
      return { ...question, answers: answers.map((one) => (one === answer ? { ...one, text: words(edit.text, LONGEST.answer, "An answer") } : one)) };
    }
    case "dropAnswer": {
      const answer = found(answers, edit.id, "answer");
      if (question.decision?.answer === answer.id) throw new Refused("You decided on that answer. Reopen the question first.");
      return { ...question, answers: answers.filter((one) => one !== answer), evidence: evidence.map((one) => ({ ...one, marks: without(one.marks, answer.id) })) };
    }
    case "addEvidence": {
      const { id, text, source = "", quote = "", must = null, weight = "weak", by = "You", marks = {}, aside = false, doubt = null } = edit.evidence;
      if (evidence.some((one) => one.id === id)) return question;
      if (evidence.length >= MOST.evidence) throw new Refused(`A question holds ${MOST.evidence} pieces of evidence. Remove one first.`);
      for (const answer of Object.keys(marks)) found(answers, answer, "answer");
      return { ...question, evidence: put(evidence, { id, text: words(text, LONGEST.evidence, "Evidence"), source: optional(source, LONGEST.source, "The source"), quote: byLine(quote), must, weight, by, marks, aside, doubt }, edit.at) };
    }
    case "changeEvidence": {
      const piece = found(evidence, edit.id, "evidence");
      const { text = piece.text, source = piece.source, quote = piece.quote, weight = piece.weight, aside = piece.aside, doubt = piece.doubt } = edit;
      const next: Evidence = {
        ...piece,
        text: words(text, LONGEST.evidence, "Evidence"),
        source: optional(source, LONGEST.source, "The source"),
        quote: byLine(quote),
        weight,
        aside,
        doubt: doubt === null ? null : { ...doubt, why: words(doubt.why, LONGEST.why, "A doubt") },
      };
      return { ...question, evidence: evidence.map((one) => (one === piece ? next : one)) };
    }
    case "dropEvidence": {
      const piece = found(evidence, edit.id, "evidence");
      return { ...question, evidence: evidence.filter((one) => one !== piece) };
    }
    case "mark": {
      const piece = found(evidence, edit.evidence, "evidence");
      const answer = found(answers, edit.answer, "answer");
      const marks = edit.side === null ? without(piece.marks, answer.id) : { ...piece.marks, [answer.id]: edit.side };
      return { ...question, evidence: evidence.map((one) => (one === piece ? { ...one, marks } : one)) };
    }
    case "decide": {
      if (edit.decision === null) return { ...question, decision: null };
      const answer = found(answers, edit.decision.answer, "answer");
      return { ...question, decision: { ...edit.decision, answer: answer.id, note: optional(edit.decision.note, LONGEST.note, "The reason") } };
    }
    case "bringReply":
      return { ...question, reply: edit.reply };
  }
}

/** The board after `edits`, all of them or none. Throws {@link Refused}. */
export function apply(board: Board, edits: readonly Edit[]): Board {
  let { questions } = board;
  for (const edit of edits) {
    if (edit.do === "open" || edit.do === "restore") {
      const question: Question = edit.do === "restore" ? edit.question : { id: edit.id, text: words(edit.text, LONGEST.question, "The question"), answers: [], evidence: [], decision: null, reply: null };
      if (questions.some((one) => one.id === question.id)) continue;
      if (questions.length >= MOST.questions) throw new Refused(`The board holds ${MOST.questions} questions. Remove one first.`);
      questions = put(questions, question, edit.do === "restore" ? edit.at : 0);
    } else {
      const question = found(questions, edit.question, "question");
      questions = edit.do === "remove" ? questions.filter((one) => one !== question) : questions.map((one) => (one === question ? changed(one, edit) : one));
    }
  }
  return { questions, version: board.version + 1 };
}

/** How one answer stands. */
export interface Standing {
  readonly answer: Answer;
  /** Its letter on the board, by its place there. */
  readonly letter: string;
  readonly score: number;
  readonly supports: number;
  readonly against: number;
  /** What rules it out. An answer with any of these can't lead. */
  readonly ruledOutBy: readonly Evidence[];
}
const LETTERS = "ABCDE";
const PULL: Readonly<Record<Side | "none", number>> = { for: 1, against: -1, out: 0, none: 0 };

/** The answers in the board's order, and the one that leads: of those not ruled out the only highest, when it is above zero, or the only one left, when nothing outweighs it. */
export function standings({ answers, evidence }: Pick<Question, "answers" | "evidence">): { readonly all: readonly Standing[]; readonly leader: Answer | null; readonly tied: boolean } {
  const counted = evidence.filter((piece) => !piece.aside);
  const all = answers.map((answer, at) => {
    const that = (side: Side) => counted.filter((piece) => piece.marks[answer.id] === side);
    const score = counted.reduce((sum, piece) => sum + COUNTS[piece.weight] * PULL[piece.marks[answer.id] ?? "none"], 0);
    return { answer, letter: LETTERS[at]!, score, supports: that("for").length, against: that("against").length, ruledOutBy: that("out") };
  });
  const left = all.filter((one) => one.ruledOutBy.length === 0);
  const top = Math.max(0, ...left.map((one) => one.score));
  const onlyOneLeft = left.length === 1 && all.length > 1;
  const first = top === 0 && !onlyOneLeft ? [] : left.filter((one) => one.score === top);
  return { all, leader: first.length === 1 ? first[0]!.answer : null, tied: first.length > 1 };
}

/** What the evidence says, in one line. */
export function verdict(question: Question): string {
  const { all, leader, tied } = standings(question);
  if (all.length === 0) return "No answers to weigh yet";
  if (all.every((one) => one.ruledOutBy.length > 0)) return "Every answer is ruled out";
  if (tied) return "The evidence is split";
  if (leader === null) {
    if (question.evidence.length > 0 && question.evidence.every((piece) => piece.aside)) return "All the evidence is set aside";
    return question.evidence.some((piece) => !piece.aside && Object.keys(piece.marks).length > 0) ? "No answer holds up yet" : "No evidence yet";
  }
  return `Favors “${leader.text}”`;
}

/** The pieces that each change which answer leads when they stop counting. */
export function hinges(question: Question): readonly Evidence[] {
  const { leader } = standings(question);
  if (leader === null) return [];
  return question.evidence.filter((piece) => !piece.aside && standings({ ...question, evidence: question.evidence.filter((one) => one !== piece) }).leader?.id !== leader.id);
}
const leads = ({ all, leader, tied }: ReturnType<typeof standings>): string => {
  if (leader !== null) return `“${leader.text}” leads`;
  if (!tied) return "no answer holds up";
  const left = all.filter((one) => one.ruledOutBy.length === 0);
  return `${left.filter((one) => one.score === Math.max(...left.map(({ score }) => score))).map((one) => one.letter).join(" and ")} tie`;
};
/** What the evidence says once `piece` doesn't count, in a few words: "“B” leads". */
export const withoutIt = (question: Question, piece: Evidence): string => leads(standings({ ...question, evidence: question.evidence.filter((one) => one !== piece) }));

/** The counted evidence with a doubt the user hasn't settled. */
export const doubted = (question: Question): readonly Evidence[] => question.evidence.filter((piece) => !piece.aside && piece.doubt !== null && !piece.doubt.kept);
/** Which answers are ruled out and by what, a sentence for each. */
export const ruledOut = (question: Question): readonly string[] =>
  standings(question)
    .all.filter((one) => one.ruledOutBy.length > 0)
    .map((one) => `“${one.answer.text}” is ruled out: ${one.ruledOutBy.map((piece) => `${asQuote(piece)}${piece.must === null ? "" : ` (see the words quoted as the requirement, from ${piece.must.source})`}`).join("; ")}.`);
/** Its words inside a sentence, without a full stop of their own. */
const asQuote = (piece: Evidence): string => piece.text.replace(/\.$/, "");
/** What the lead depends on, in a sentence. Empty while nothing leads. */
export function dependsOn(question: Question): string {
  if (standings(question).leader === null) return "";
  const keys = hinges(question);
  if (keys.length === 0) return "No single piece of evidence changes which answer leads.";
  if (keys.length === 1) return `It depends on one piece of evidence: “${asQuote(keys[0]!)}”. Without it, ${withoutIt(question, keys[0]!)}.`;
  return `It is fragile: losing any one of ${keys.length} pieces of evidence changes which answer leads.`;
}

/** Whether `piece` says the same about every answer, so it can't help to choose between them. */
export const saysNothing = (question: Question, piece: Evidence): boolean => question.answers.length > 1 && new Set(question.answers.map((answer) => piece.marks[answer.id])).size === 1 && Object.keys(piece.marks).length > 0;

/** Whether a teammate added it without words that were found in its source. */
export const unconfirmed = (piece: Evidence): boolean => piece.by !== "You" && piece.quote === "";

const withoutAll = (question: Question, pieces: readonly Evidence[]): string => leads(standings({ ...question, evidence: question.evidence.filter((one) => !pieces.includes(one)) }));
/** Whether some of `doubts` holding, and the rest not, would change what leads. */
const someChange = (question: Question, doubts: readonly Evidence[], now: string): boolean =>
  Array.from({ length: 2 ** doubts.length }, (_, some) => doubts.filter((_, at) => (some >> at) & 1)).some((some) => withoutAll(question, some) !== now);

/** What is still missing before this is worth deciding on. */
export function missing(question: Question): readonly string[] {
  const { all, leader } = standings(question);
  const counted = question.evidence.filter((piece) => !piece.aside);
  const plain = (count: number, one: string, more: string) => (count === 1 ? `1 ${one}` : `${count} ${more}`);
  const found: string[] = [];
  if (all.length === 1) found.push("There is only one answer, so nothing to compare it with.");
  if (counted.length === 0) return found;
  const bare = all.filter((one) => one.supports + one.against + one.ruledOutBy.length === 0);
  if (bare.length > 0) found.push(`No evidence yet on ${bare.map((one) => one.letter).join(", ")}.`);
  if (leader !== null && all.find((one) => one.answer === leader)!.against === 0) found.push(`Nothing here argues against “${leader.text}”.`);
  const doubts = doubted(question);
  if (doubts.length > 0) {
    const now = leads(standings(question));
    const all = withoutAll(question, doubts);
    const what = all !== now ? `If ${doubts.length === 1 ? "it holds" : "they all hold"}, ${all}.` : doubts.length > 8 ? "They are too many to say what some of them alone would change." : someChange(question, doubts, now) ? "Some of them alone could change the answer." : `The answer stays the same ${doubts.length === 1 ? "either way" : "whichever of them hold"}.`;
    found.push(`${plain(doubts.length, "doubt isn't", "doubts aren't")} settled. ${what}`);
  }
  const unproven = counted.filter(unconfirmed).length;
  if (unproven > 0) found.push(`${plain(unproven, "piece of evidence isn't", "pieces of evidence aren't")} confirmed: no words from the source back ${unproven === 1 ? "it" : "them"} up.`);
  for (const one of all) if (one.ruledOutBy.length > 0 && one.ruledOutBy.every((piece) => piece.by !== "You" && piece.must === null)) found.push(`“${one.answer.text}” is ruled out, with no requirement quoted for it. Check that it really can't be.`);
  const bareSource = counted.filter((piece) => piece.source === "").length;
  if (bareSource > 0) found.push(`${plain(bareSource, "piece of evidence has", "pieces of evidence have")} no source.`);
  return found;
}

/** Further behind than any score can be. */
const RULED_OUT = -1_000;
/** By how much `answer` is ahead of the best other one still in the running, or of zero when they are all below it. Above zero whenever it leads. */
export function margin(question: Question, answer: string): number {
  const { all, leader } = standings(question);
  const own = all.find((one) => one.answer.id === answer)!;
  if (own.ruledOutBy.length > 0) return RULED_OUT;
  // The only one left leads with nothing to its name.
  return Math.max(leader === own.answer ? 1 : -Infinity, own.score - Math.max(0, ...all.filter((one) => one !== own && one.ruledOutBy.length === 0).map((one) => one.score)));
}

/** What the evidence says now, when it no longer backs the decision, or speaks against it more than it did that day. Empty otherwise. */
export function overtaken(question: Question): string {
  const { decision } = question;
  if (decision === null) return "";
  const { leader, tied } = standings(question);
  const now = margin(question, decision.answer);
  if (leader?.id === decision.answer || now >= decision.margin) return "";
  if (now === RULED_OUT) return "The evidence rules this out now";
  if (decision.margin < 0) return "The evidence speaks against this more than it did";
  return leader !== null ? `The evidence now favors “${leader.text}”` : tied ? "The evidence is split now" : "No answer holds up now";
}
/** Which answer the evidence favors, when the user decided on another. Empty otherwise. */
export function favorsOther(question: Question): string {
  const { leader } = standings(question);
  return question.decision !== null && leader !== null && leader.id !== question.decision.answer ? `The evidence favors “${leader.text}”.` : "";
}

/** What waits for the user: doubts to settle in open questions, and decisions the evidence has turned against. */
export const waiting = ({ questions }: Board): number =>
  questions.reduce((sum, one) => sum + (one.decision === null ? doubted(one).length : overtaken(one) === "" ? 0 : 1), 0);

/** What changed about who leads between two boards, in words. Empty when nothing did. */
export function news(before: Board, after: Board): string {
  return after.questions
    .map((question) => {
      const old = before.questions.find((one) => one.id === question.id);
      const was = old === undefined ? null : standings(old).leader;
      const now = standings(question);
      if (was === null || was.id === now.leader?.id) return "";
      return now.leader !== null ? `“${now.leader.text}” leads now.` : now.tied ? "The evidence is split now." : "No answer holds up now.";
    })
    .filter(Boolean)
    .join(" ");
}

export const signed = (value: number): string => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : "0");

/** The question as a short write-up in Markdown, to paste into a document or a message. */
export function writeUp(question: Question): string {
  const { all, leader } = standings(question);
  const letters = (piece: Evidence, side: Side) => all.filter((one) => piece.marks[one.answer.id] === side).map((one) => one.letter);
  const line = (piece: Evidence) => {
    const [helps, hurts, out] = [letters(piece, "for"), letters(piece, "against"), letters(piece, "out")];
    const does = [helps.length > 0 ? `supports ${helps.join(", ")}` : "", hurts.length > 0 ? `argues against ${hurts.join(", ")}` : "", out.length > 0 ? `rules out ${out.join(", ")}` : ""].filter(Boolean).join("; ") || "bears on none of the answers";
    const { doubt, aside } = piece;
    return [
      `- ${piece.text} (${piece.weight}; ${does}${piece.by === "You" ? "" : `; added by ${piece.by}`}). ${piece.source === "" ? "No source given." : `Source: ${piece.source}`}`,
      ...(piece.quote === "" ? (unconfirmed(piece) ? ["  - Not confirmed: no words from the source were found there."] : []) : [`  - The source says: “${piece.quote.replace(/\n/g, " / ")}”`]),
      ...(piece.must === null ? [] : [`  - Quoted as the requirement, from ${piece.must.source}: “${piece.must.quote.replace(/\n/g, " / ")}”`]),
      ...(doubt === null ? (aside ? ["  - Set aside without a reason."] : []) : [`  - ${aside ? "Set aside" : doubt.kept ? "Doubted, and kept" : "Doubted, not settled"}: ${doubt.why}${doubt.by === "You" ? "" : ` (${doubt.by})`}`]),
    ].join("\n");
  };
  const { decision } = question;
  const chosen = decision === null ? undefined : question.answers.find((one) => one.id === decision.answer);
  const [counted, aside] = [question.evidence.filter((piece) => !piece.aside), question.evidence.filter((piece) => piece.aside)];
  return [
    `# ${question.text}`,
    ...(chosen === undefined ? ["", leader === null ? `**Not decided.** ${verdict(question)}.` : `**Not decided.** The evidence favors: ${leader.text}`] : ["", `**Decided ${decision!.on}:** ${chosen.text}`, ...(decision!.note === "" ? [] : ["", decision!.note]), ...(overtaken(question) === "" ? [] : ["", `**Changed since:** ${overtaken(question)}.`])]),
    ...(dependsOn(question) === "" ? [] : ["", `**What that depends on:** ${[favorsOther(question), dependsOn(question)].filter(Boolean).join(" ")}`]),
    ...(ruledOut(question).length === 0 ? [] : ["", ruledOut(question).join(" ")]),
    ...(missing(question).length === 0 ? [] : ["", `**Still open:** ${missing(question).join(" ")}`]),
    "",
    "## Answers weighed",
    "",
    ...all.map((one) => `- **${one.letter}. ${one.answer.text}**: ${one.ruledOutBy.length > 0 ? "ruled out, otherwise " : ""}${signed(one.score)} (${one.supports} for, ${one.against} against)`),
    ...(counted.length === 0 ? [] : ["", "## Evidence", "", ...counted.map(line)]),
    ...(aside.length === 0 ? [] : ["", "## Set aside, not counted", "", ...aside.map(line)]),
    "",
    `Strong evidence counts ${COUNTS.strong}, weak evidence ${COUNTS.weak}. An answer that is ruled out can't lead.`,
    "",
  ].join("\n");
}

/** The id of Analyst's conversation for one job on a question. */
export const conversationFor = (question: string, job: "find" | "challenge"): string => `evidence-board-${question}-${job}`;
/** The question such a conversation is about. `undefined` for any other conversation. */
export const questionOf = (conversation: string): string | undefined => /^evidence-board-(.+)-(?:find|challenge)$/.exec(conversation)?.[1];

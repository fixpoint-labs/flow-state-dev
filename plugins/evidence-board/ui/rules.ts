/**
 * The rules of the board: what a question holds, what each edit does, which answer the evidence
 * favors, and what that depends on.
 *
 * Pure, and shared: the screen applies an edit here before the server answers, and the server
 * (`kit/`) applies the same edit here to what is stored. It lives in `ui/` because a screen can't
 * import from `kit/`.
 */
export type Weight = "strong" | "weak";
export type Side = "for" | "against";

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
  readonly weight: Weight;
  readonly by: string;
  /** What it does to each answer, by the answer's id. One it says nothing about is left out. */
  readonly marks: Readonly<Record<string, Side>>;
  /** Kept on the board, but not counted. */
  readonly aside: boolean;
  /** Why somebody thinks it shouldn't count. */
  readonly doubt: { readonly by: string; readonly why: string } | null;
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
export const LONGEST = { question: 160, answer: 100, evidence: 240, source: 300, why: 160, note: 600, reply: 6_000 } as const;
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
  | ({ readonly do: "changeEvidence"; readonly question: string; readonly id: string } & Partial<Pick<Evidence, "text" | "source" | "weight" | "aside" | "doubt">>)
  | { readonly do: "dropEvidence"; readonly question: string; readonly id: string }
  | { readonly do: "mark"; readonly question: string; readonly evidence: string; readonly answer: string; readonly side: Side | null }
  | { readonly do: "decide"; readonly question: string; readonly decision: Decision | null }
  | { readonly do: "bringReply"; readonly question: string; readonly reply: NonNullable<Question["reply"]> };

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
      const { id, text, source = "", weight = "weak", by = "You", marks = {}, aside = false, doubt = null } = edit.evidence;
      if (evidence.some((one) => one.id === id)) return question;
      if (evidence.length >= MOST.evidence) throw new Refused(`A question holds ${MOST.evidence} pieces of evidence. Remove one first.`);
      for (const answer of Object.keys(marks)) found(answers, answer, "answer");
      return { ...question, evidence: put(evidence, { id, text: words(text, LONGEST.evidence, "Evidence"), source: optional(source, LONGEST.source, "The source"), weight, by, marks, aside, doubt }, edit.at) };
    }
    case "changeEvidence": {
      const piece = found(evidence, edit.id, "evidence");
      const { text = piece.text, source = piece.source, weight = piece.weight, aside = piece.aside, doubt = piece.doubt } = edit;
      const next: Evidence = {
        ...piece,
        text: words(text, LONGEST.evidence, "Evidence"),
        source: optional(source, LONGEST.source, "The source"),
        weight,
        aside,
        doubt: doubt === null ? null : { by: doubt.by, why: words(doubt.why, LONGEST.why, "A doubt") },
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
}
const LETTERS = "ABCDE";
const pull = (piece: Evidence, answer: string): number => (piece.marks[answer] === undefined ? 0 : COUNTS[piece.weight] * (piece.marks[answer] === "for" ? 1 : -1));

/** The answers in the board's order, and the one that leads: the only highest, when it is above zero. */
export function standings({ answers, evidence }: Pick<Question, "answers" | "evidence">): { readonly all: readonly Standing[]; readonly leader: Answer | null; readonly tied: boolean } {
  const counted = evidence.filter((piece) => !piece.aside);
  const all = answers.map((answer, at) => {
    const marked = counted.filter((piece) => piece.marks[answer.id] !== undefined);
    const supports = marked.filter((piece) => piece.marks[answer.id] === "for").length;
    return { answer, letter: LETTERS[at]!, score: marked.reduce((sum, piece) => sum + pull(piece, answer.id), 0), supports, against: marked.length - supports };
  });
  const top = Math.max(0, ...all.map((one) => one.score));
  const first = top === 0 ? [] : all.filter((one) => one.score === top);
  return { all, leader: first.length === 1 ? first[0]!.answer : null, tied: first.length > 1 };
}

/** What the evidence says, in one line. */
export function verdict(question: Question): string {
  const { all, leader, tied } = standings(question);
  if (all.length === 0) return "No answers to weigh yet";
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
/** What the evidence says once `piece` doesn't count, in a few words: "“B” leads". */
export const withoutIt = (question: Question, piece: Evidence): string => {
  const { leader, tied } = standings({ ...question, evidence: question.evidence.filter((one) => one !== piece) });
  return leader !== null ? `“${leader.text}” leads` : tied ? "it's a tie" : "no answer holds up";
};
/** What the lead depends on, in a sentence. Empty while nothing leads. */
export function dependsOn(question: Question): string {
  if (standings(question).leader === null) return "";
  const keys = hinges(question);
  if (keys.length === 0) return "No single piece of evidence changes this.";
  if (keys.length === 1) return `It depends on one piece of evidence: “${keys[0]!.text}”. Without it, ${withoutIt(question, keys[0]!)}.`;
  return `It is fragile: losing any one of ${keys.length} pieces of evidence changes it.`;
}

/** Whether `piece` says the same about every answer, so it can't help to choose between them. */
export const saysNothing = (question: Question, piece: Evidence): boolean => question.answers.length > 1 && new Set(question.answers.map((answer) => piece.marks[answer.id])).size === 1 && Object.keys(piece.marks).length > 0;

/** What is still missing before this is worth deciding on. */
export function missing(question: Question): readonly string[] {
  const { all, leader } = standings(question);
  const counted = question.evidence.filter((piece) => !piece.aside);
  const plain = (count: number, one: string, more: string) => (count === 1 ? `1 ${one}` : `${count} ${more}`);
  const found: string[] = [];
  if (all.length === 1) found.push("There is only one answer, so nothing to compare it with.");
  if (counted.length === 0) return found;
  const bare = all.filter((one) => one.supports + one.against === 0);
  if (bare.length > 0) found.push(`No evidence yet on ${bare.map((one) => one.letter).join(", ")}.`);
  if (leader !== null && all.find((one) => one.answer === leader)!.against === 0) found.push(`Nothing argues against “${leader.text}”. Has anyone looked?`);
  const doubts = counted.filter((piece) => piece.doubt !== null).length;
  if (doubts > 0) found.push(`${plain(doubts, "doubt is", "doubts are")} waiting for you.`);
  const bareSource = counted.filter((piece) => piece.source === "").length;
  if (bareSource > 0) found.push(`${plain(bareSource, "piece of evidence has", "pieces of evidence have")} no source.`);
  return found;
}

/** By how much `answer` is ahead of the best other one, or of zero when they are all below it. It leads when this is above zero. */
export function margin(question: Question, answer: string): number {
  const { all } = standings(question);
  const own = all.find((one) => one.answer.id === answer)!.score;
  return own - Math.max(0, ...all.filter((one) => one.answer.id !== answer).map((one) => one.score));
}

/** What the evidence says now, when it has turned against the decision since. Empty when it hasn't, and for a decision that went against it from the start. */
export function overtaken(question: Question): string {
  const { decision } = question;
  if (decision === null || decision.margin < 0) return "";
  const now = margin(question, decision.answer);
  if (now > 0 || (now === 0 && decision.margin === 0)) return "";
  const { leader, tied } = standings(question);
  return leader !== null ? `The evidence now favors “${leader.text}”` : tied ? "The evidence is split now" : "No answer holds up now";
}
/** Which answer the evidence favors, when the user decided on another. Empty otherwise. */
export function favorsOther(question: Question): string {
  const { leader } = standings(question);
  return question.decision !== null && leader !== null && leader.id !== question.decision.answer ? `The evidence favors “${leader.text}”.` : "";
}

/** What waits for the user: doubts to settle in open questions, and decisions the evidence has turned against. */
export const waiting = ({ questions }: Board): number =>
  questions.reduce((sum, one) => sum + (one.decision === null ? one.evidence.filter((piece) => !piece.aside && piece.doubt !== null).length : overtaken(one) === "" ? 0 : 1), 0);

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
    const [helps, hurts] = [letters(piece, "for"), letters(piece, "against")];
    const does = [helps.length > 0 ? `supports ${helps.join(", ")}` : "", hurts.length > 0 ? `argues against ${hurts.join(", ")}` : ""].filter(Boolean).join("; ") || "bears on none of the answers";
    return `- ${piece.text} (${piece.weight}; ${does}). ${piece.source === "" ? "No source given." : `Source: ${piece.source}`}`;
  };
  const { decision } = question;
  const chosen = decision === null ? undefined : question.answers.find((one) => one.id === decision.answer);
  const [counted, aside] = [question.evidence.filter((piece) => !piece.aside), question.evidence.filter((piece) => piece.aside)];
  return [
    `# ${question.text}`,
    ...(chosen === undefined ? ["", leader === null ? `**Not decided.** ${verdict(question)}.` : `**Not decided.** The evidence favors: ${leader.text}`] : ["", `**Decided ${decision!.on}:** ${chosen.text}`, ...(decision!.note === "" ? [] : ["", decision!.note]), ...(overtaken(question) === "" ? [] : ["", `**Changed since:** ${overtaken(question)}.`])]),
    ...(dependsOn(question) === "" ? [] : ["", `**What that depends on:** ${[favorsOther(question), dependsOn(question)].filter(Boolean).join(" ")}`]),
    ...(missing(question).length === 0 ? [] : ["", `**Still open:** ${missing(question).join(" ")}`]),
    "",
    "## Answers weighed",
    "",
    ...all.map((one) => `- **${one.letter}. ${one.answer.text}**: ${signed(one.score)} (${one.supports} for, ${one.against} against)`),
    ...(counted.length === 0 ? [] : ["", "## Evidence", "", ...counted.map(line)]),
    ...(aside.length === 0 ? [] : ["", "## Set aside, not counted", "", ...aside.map((piece) => `${line(piece)}${piece.doubt === null ? "" : ` Why: ${piece.doubt.why}`}`)]),
    "",
    `Strong evidence counts ${COUNTS.strong}, weak evidence ${COUNTS.weak}.`,
    "",
  ].join("\n");
}

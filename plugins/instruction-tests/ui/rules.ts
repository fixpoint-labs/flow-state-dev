/**
 * What makes a result true: how a check is decided, when it counts as better or worse, and what may
 * change. Pure, and used by both the server and the screens.
 */
import { modelName } from "./models";

/** What a good answer must do. All but `judged` are decided by code. */
export const KINDS = ["most", "least", "has", "lacks", "judged"] as const;
export type Kind = (typeof KINDS)[number];
export interface Check {
  readonly id: string;
  readonly kind: Kind;
  /** The words to look for, or the sentence to judge by. Empty for a word count. */
  readonly words: string;
  /** The word count of `most` and `least`. */
  readonly count: number | null;
}
/** A saved request. */
export interface Saved {
  readonly id: string;
  readonly worker: string;
  readonly request: string;
  /** What the answer may draw on: pasted text, or what the teammate had read. */
  readonly material: string;
  readonly checks: readonly Check[];
  /** The reply it was saved from. */
  readonly reply: string | null;
  readonly at: number;
}
/** What a teammate is told, and the model it runs on. */
export interface Version {
  readonly core: string;
  readonly added: string;
  readonly model: string;
  /** Whether that is the team's model, and not one the teammate was given. */
  readonly team?: boolean;
}
/** One check on one answer. `met` is `null` when it couldn't be told. */
export interface Mark {
  readonly met: boolean | null;
  /** The answer's own words that show it. */
  readonly quote: string | null;
  readonly why: string | null;
}
export const SIDES = ["now", "changed"] as const;
export type Side = (typeof SIDES)[number];
export interface Answer {
  /** Which run of the request this is, from 0. */
  readonly n: number;
  /** `null` when the model gave none, with `why`. */
  readonly text: string | null;
  readonly why: string | null;
  readonly words: number;
  /** One for each check, in the checks' order. */
  readonly marks: readonly Mark[];
  /** Written, but still to be judged once more: the judge failed on it. */
  readonly again?: boolean;
}
export type Verdict = "worse" | "better" | "close" | "unsure" | "same";
export type Call = "worse" | "better" | "same";
/** A saved request as it was when the change was tested, and its answers. */
export interface Tested {
  readonly id: string;
  readonly request: string;
  readonly material: string;
  readonly checks: readonly Check[];
  readonly now: readonly Answer[];
  readonly changed: readonly Answer[];
  /** The user's own word on it, which stands before the checks'. */
  readonly call: Call | null;
  /** Whether the user asked for more answers than the rounds give. */
  readonly more?: boolean;
  /** Whether the user stopped those, so that what came in is the result. */
  readonly enough?: boolean;
}
export type Outcome = "applied" | "dropped" | "undone";
/** One tested change. */
export interface Run {
  readonly id: string;
  readonly worker: string;
  readonly name: string;
  readonly at: number;
  /** Whether the teammate's own instructions can't be changed, only added to. */
  readonly fixed: boolean;
  readonly now: Version;
  readonly changed: Version;
  readonly tests: readonly Tested[];
  /** When something last landed. */
  readonly beat: number;
  readonly stopped: boolean;
  /** How often it was finished again. Answers asked for before the last time aren't started any more. */
  readonly turn: number;
  readonly outcome: Outcome | null;
  readonly version: number;
}
/** A tested change in the list. */
export interface Summary {
  readonly id: string;
  readonly worker: string;
  readonly at: number;
  readonly change: string;
  readonly counts: Readonly<Record<Verdict, number>>;
  /** The requests that got worse. */
  readonly broke: readonly string[];
  /** Whether no model gave a single answer. */
  readonly silent?: boolean;
  readonly landed: number;
  readonly wanted: number;
  readonly beat: number;
  readonly stopped: boolean;
  readonly outcome: Outcome | null;
  readonly version: number;
}
export interface Kept {
  readonly saved: readonly Saved[];
  readonly runs: readonly Summary[];
  readonly version: number;
}
export const EMPTY: Kept = { saved: [], runs: [], version: 0 };

/** The most characters each text may have. Of a longer answer only the start is kept, but its checks read all of it. */
export const LONGEST = { request: 6_000, material: 24_000, instructions: 24_000, words: 240, answer: 16_000, quote: 300 } as const;
/** How many saved requests and kept results a teammate can have, and how many checks a request can. */
export const MOST = { requests: 12, checks: 5, runs: 30 } as const;
/** How often each version answers a request, and how often once the two differ. */
export const ROUNDS = [3, 6] as const;
/** How often each version answers a request in all once the user asks for more. */
export const MORE = 12;
/** A test nothing has landed in for this long was cut off. */
export const QUIET = 180_000;

/** A change that isn't made, with the reason in the user's words. */
export class Refused extends Error {}

// ---- Deciding a check

const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
/** Words as a reader counts them: a dash, a bullet or a list's number is none, and a dash between two words parts them. Chinese and Japanese put no spaces between words, so each character counts. */
export const countWords = (text: string): number =>
  (text.match(UNSPACED)?.length ?? 0) + text.replace(UNSPACED, " ").replace(/^\s*\d+[.)]\s/gm, " ").split(/[\s—]+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** Scripts whose words join up without a space, or take endings straight after them, so where a word ends can't be told from its neighbours. */
const JOINED = "\\p{scx=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{scx=Hangul}\\p{scx=Thai}\\p{scx=Lao}\\p{scx=Khmer}\\p{scx=Myanmar}";
/** A letter or digit that would make a word longer. */
const LETTER = `(?![${JOINED}])[\\p{L}\\p{N}]`;
const EDGE = new RegExp(`^${LETTER}`, "u");
const EACH_JOINED = new RegExp(`[${JOINED}]`, "gu");
const MARKUP = /[*_`#>]+/g;
/** Text with its markup, spacing, quote marks, dashes and capitals evened out, so the same words compare equal. */
const even = (text: string, keepMarks = false): string =>
  (keepMarks ? text : text.replace(MARKUP, ""))
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[‐‑‒–—−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
/** Whether `phrase` stands in `text` as whole words: "free" isn't in "freely", nor "$49" in "$49.99", but it is in "$49.00". In Chinese, Japanese, Korean, Thai and the like, anywhere will do. */
export function contains(text: string, phrase: string): boolean {
  // A mark by itself is looked for as it is: "no em dashes" says nothing of hyphens.
  if (phrase.trim() !== "" && !/[\p{L}\p{N}]/u.test(phrase)) return text.includes(phrase.trim());
  // "C#" and "snake_case" are looked for as they are written.
  const keepMarks = phrase.search(MARKUP) !== -1;
  const wanted = even(phrase, keepMarks);
  if (wanted === "") return false;
  const letters = [...wanted];
  const source = `${EDGE.test(letters[0]!) ? `(?<!${LETTER})${/\d/.test(letters[0]!) ? "(?<!\\d[.,])" : ""}` : ""}${wanted.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}${EDGE.test(letters.at(-1)!) ? `(?!${LETTER})${/\d/.test(letters.at(-1)!) ? "(?![.,](?!00?(?!\\d))\\d)" : ""}` : ""}`;
  return new RegExp(source, "u").test(even(text, keepMarks));
}
/** Whether a quote's words really stand in `text`, in a row. Punctuation is left out: a judge rarely copies an arrow or a dash as it was. */
export function quoted(text: string, quote: string): boolean {
  const bare = (from: string) => ` ${(even(from).replace(EACH_JOINED, " $& ").match(/[\p{L}\p{N}$€£%]+/gu) ?? []).join(" ")} `;
  return bare(quote).trim() !== "" && bare(text).includes(bare(quote));
}

/** An exact check's mark on `text`. */
export function decide(check: Check, text: string): Mark {
  const count = countWords(text);
  switch (check.kind) {
    case "most":
      return { met: count <= check.count!, quote: null, why: null };
    case "least":
      return { met: count >= check.count!, quote: null, why: null };
    case "has":
      return { met: contains(text, check.words), quote: null, why: null };
    case "lacks":
      return { met: !contains(text, check.words), quote: null, why: null };
    case "judged":
      throw new Error("A judged check isn't decided by code.");
  }
}
export interface Ruling {
  readonly check: number;
  readonly met: boolean;
  /** Empty when nothing in the answer shows it. */
  readonly quote: string;
  readonly why: string;
}
const UNJUDGED = "The judge gave no answer on this.";
/** A judge's word on `text`. It counts only when the words it quotes are really there. `failure` is why the judge gave none. */
export function weigh(ruling: Ruling | undefined, text: string, failure: string | null = null): Mark {
  if (ruling === undefined) return { met: null, quote: null, why: failure === null ? UNJUDGED : `${UNJUDGED} ${failure}` };
  const why = ruling.why.trim().slice(0, LONGEST.quote) || null;
  const quote = ruling.quote.trim().replace(/^[.,;:]\s*|\*\*|`/g, "");
  // A judge asked about something that isn't there may "quote" a lone comma.
  if (countWords(quote) === 0) return { met: ruling.met, quote: null, why };
  if (!quoted(text, quote)) return { met: null, quote: null, why: `The judge quoted words that aren't in the answer: “${cut(quote, 120)}”` };
  return { met: ruling.met, quote: quote.slice(0, LONGEST.quote), why };
}

/** A check in words. */
export function checkWords({ kind, words, count }: Check): string {
  if (kind === "most") return `At most ${count} words`;
  if (kind === "least") return `At least ${count} words`;
  if (kind === "has") return `Contains “${words}”`;
  if (kind === "lacks") return `Doesn't contain “${words}”`;
  return words;
}

// ---- Better, worse or the same

export interface Tally {
  readonly met: number;
  readonly of: number;
}
export const tally = (answers: readonly Answer[], check: number): Tally => {
  const told = answers.map((one) => one.marks[check]?.met ?? null).filter((met) => met !== null);
  return { met: told.filter(Boolean).length, of: told.length };
};
/** How check number `check` moved. It takes at least half the answers to say better or worse. Once there are ten or more, five in twelve do: by then chance alone moves fewer. */
export function moved(test: Tested, check: number): Verdict {
  const [now, changed] = [tally(test.now, check), tally(test.changed, check)];
  if (now.of < 2 || changed.of < 2) return "unsure";
  // In whole numbers: 12 of 12 to 7 of 12 is five in twelve exactly.
  const [by, all] = [changed.met * now.of - now.met * changed.of, now.of * changed.of];
  const enough = Math.min(now.of, changed.of) >= 10 ? Math.abs(by) * 12 >= all * 5 : Math.abs(by) * 2 >= all;
  return by === 0 ? "same" : !enough ? "close" : by < 0 ? "worse" : "better";
}
/** The checks that fewer answers passed with the change, however little: a promise kept in four answers of six is one that breaks. */
export const slipped = (test: Tested): number[] =>
  test.checks.flatMap((_, at) => {
    const [now, changed] = [tally(test.now, at), tally(test.changed, at)];
    return now.of > 0 && changed.of > 0 && changed.met / changed.of < now.met / now.of ? [at] : [];
  });
/** What the checks say of a request. One that broke, slipped or couldn't be told outweighs one that improved. */
export function verdictOf(test: Tested): Verdict {
  const all = test.checks.map((_, at) => moved(test, at));
  if (all.includes("worse")) return "worse";
  if (all.includes("unsure")) return "unsure";
  if (slipped(test).length > 0) return "close";
  return (["better", "close"] as const).find((one) => all.includes(one)) ?? "same";
}
/** The pair of answers that shows the most: a check that fell where the change fails it, then one that rose. */
export function tellingPair(test: Tested): number | undefined {
  const ns = [...new Set([...test.now, ...test.changed].map((one) => one.n))].sort((a, b) => a - b);
  const met = (side: Side, n: number, at: number) => test[side].find((one) => one.n === n)?.marks[at]?.met ?? null;
  const fell = [...slipped(test)].sort((a, b) => Number(moved(test, b) === "worse") - Number(moved(test, a) === "worse"));
  const rose = test.checks.flatMap((_, at) => (moved(test, at) === "better" || (moved(test, at) === "close" && !fell.includes(at)) ? [at] : []));
  for (const [checks, was] of [[fell, true], [rose, false]] as const)
    for (const at of checks) {
      const apart = ns.find((n) => met("now", n, at) === was && met("changed", n, at) === !was) ?? ns.find((n) => met("changed", n, at) === !was);
      if (apart !== undefined) return apart;
    }
  return ns.find((n) => SIDES.every((side) => test[side].some((one) => one.n === n && one.text !== null))) ?? ns[0];
}
/** The user's word when there is one, and what the checks say otherwise. */
export const resultOf = (test: Tested): Verdict => test.call ?? verdictOf(test);
const ORDER: readonly Verdict[] = ["worse", "unsure", "close", "better", "same"];
/** Worst first. */
export const worstFirst = (tests: readonly Tested[]): Tested[] => [...tests].sort((a, b) => ORDER.indexOf(resultOf(a)) - ORDER.indexOf(resultOf(b)));

// ---- What is left to run

export interface Job {
  readonly run: string;
  readonly turn: number;
  readonly test: string;
  readonly side: Side;
  readonly n: number;
}
/** How many answers a version owes: more once both gave the first round and any check differs, or the user asked. */
const owed = (test: Tested): number => {
  const [first, second] = ROUNDS;
  if (test.now.length < first || test.changed.length < first) return first;
  if (test.more === true) return MORE;
  if (test.now.length > first || test.changed.length > first) return second;
  // A model that failed every time isn't asked three times more.
  return SIDES.some((side) => test[side].every(failed)) || verdictOf(test) === "same" ? first : second;
};
/** The answers still to be written, or to be judged again. */
export const missing = (run: Run): Job[] =>
  run.tests.flatMap((test) => {
    const wanted = Array.from({ length: test.enough === true ? 0 : owed(test) }, (_, n) => n);
    // By run, then by version, so both sides fill up together.
    return wanted.flatMap((n) => SIDES.filter((side) => !test[side].some((one) => one.n === n && one.again !== true)).map((side) => ({ run: run.id, turn: run.turn, test: test.id, side, n })));
  });
export const progress = (run: Run): { landed: number; wanted: number } => {
  const landed = run.tests.reduce((sum, test) => sum + [...test.now, ...test.changed].filter((one) => one.again !== true).length, 0);
  return { landed, wanted: landed + missing(run).length };
};
/** Whether a model failed to write this answer, or to judge it. */
const failed = (one: Answer): boolean => one.text === null || one.marks.some((mark) => mark.why?.startsWith(UNJUDGED) === true);
/** Why each answer failed that a model failed to give or to judge, or `null` where it gave no reason. They can be tried again. */
export const failures = (run: Run): (string | null)[] =>
  run.tests.flatMap((test) =>
    [...test.now, ...test.changed].filter(failed).map((one) => (one.text === null ? one.why : one.marks.find((mark) => mark.why?.startsWith(UNJUDGED) === true)!.why)),
  );
/** Whether no model gave a single answer, so there is nothing to compare. */
export const silent = (run: Run): boolean => run.tests.every((test) => [...test.now, ...test.changed].every((one) => one.text === null));
export type State = "running" | "stopped" | "cut" | "done";
export const stateOf = (run: Pick<Summary, "landed" | "wanted" | "stopped" | "beat">, at: number): State =>
  run.landed >= run.wanted ? "done" : run.stopped ? "stopped" : at - run.beat > QUIET ? "cut" : "running";

// ---- Words for a result

const times = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
export const OUTCOME: Readonly<Record<Outcome, string>> = { applied: "applied", dropped: "not used", undone: "applied, then undone" };
export const VERDICT: Readonly<Record<Verdict, string>> = { worse: "Got worse", better: "Got better", close: "Too close to call", unsure: "Couldn't tell", same: "No change seen" };
export const countsOf = (run: Run): Record<Verdict, number> => {
  const counts = { worse: 0, better: 0, close: 0, unsure: 0, same: 0 };
  for (const test of run.tests) counts[resultOf(test)] += 1;
  return counts;
};
/** What happened, worst first: "1 request got worse, 2 got better." */
export function headline(counts: Readonly<Record<Verdict, number>>): string {
  const all = Object.values(counts).reduce((sum, one) => sum + one, 0);
  if (counts.same === all) return all === 1 ? "No change seen in your request" : `No change seen in ${all} requests`;
  const said: Record<Verdict, string> = { worse: "got worse", unsure: "couldn't be told", close: counts.close === 1 ? "is too close to call" : "are too close to call", better: "got better", same: "stayed the same" };
  return (["worse", "better", "unsure", "close", "same"] as const)
    .filter((one) => counts[one] > 0)
    .map((one, at) => `${at === 0 ? times(counts[one], "request") : counts[one]} ${said[one]}`)
    .join(", ");
}
export const titleOf = (run: Run): string => (silent(run) ? "No answers were written" : headline(countsOf(run)));
/** The checks that slipped, with their counts: "Contains “14 March”, 6 of 6 to 4 of 6". */
export const slips = (test: Tested): string[] =>
  slipped(test).map((at) => {
    const [now, changed] = [tally(test.now, at), tally(test.changed, at)];
    return `${checkWords(test.checks[at]!)}, ${now.met} of ${now.of} to ${changed.met} of ${changed.of}`;
  });
/** What a request that didn't move still gets wrong with the change, in its checks' words. */
export const stillMissed = (test: Tested): string[] =>
  test.checks.filter((_, at) => {
    const { met, of } = tally(test.changed, at);
    return of > 0 && met / of < 0.5;
  }).map(checkWords);

// ---- What changed

export interface Piece {
  readonly how: "same" | "out" | "in";
  readonly text: string;
}
/** The words that differ between two texts, in order. */
export function diff(before: string, after: string): Piece[] {
  const split = (text: string) => text.match(/\n|[^\S\n]+|[^\s]+/g) ?? [];
  const [a, b] = [split(before), split(after)];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const [x, y] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  const pieces: { how: Piece["how"]; text: string }[] = [];
  const put = (how: Piece["how"], text: string) => {
    if (text === "") return;
    const last = pieces.at(-1);
    if (last?.how === how) last.text += text;
    else pieces.push({ how, text });
  };
  put("same", a.slice(0, start).join(""));
  // Two long rewrites are shown whole: comparing them word by word would take a page's memory.
  if (x.length * y.length > 4_000_000) {
    put("out", x.join(""));
    put("in", y.join(""));
  } else {
    const wide = y.length + 1;
    const table = new Uint16Array((x.length + 1) * wide);
    for (let i = x.length - 1; i >= 0; i -= 1)
      for (let j = y.length - 1; j >= 0; j -= 1) table[i * wide + j] = x[i] === y[j] ? table[(i + 1) * wide + j + 1]! + 1 : Math.max(table[(i + 1) * wide + j]!, table[i * wide + j + 1]!);
    let [i, j] = [0, 0];
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        put("same", x[i]!);
        i += 1;
        j += 1;
      } else if (j >= y.length || (i < x.length && table[(i + 1) * wide + j]! >= table[i * wide + j + 1]!)) put("out", x[i++]!);
      else put("in", y[j++]!);
    }
  }
  put("same", a.slice(a.length - end).join(""));
  return pieces;
}
/** `text`, or its start with an ellipsis when it is longer than `most`. */
export const cut = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`);
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
/** The part of a version the user edits. */
export const ownOf = (version: Version, fixed: boolean): string => (fixed ? version.added : version.core);
/** A change in one line, for the list. */
export function changeWords(run: Pick<Run, "now" | "changed" | "fixed">): string {
  const parts: string[] = [];
  if (!sameWords(run.now, run.changed)) {
    // Words changed side by side are one edit, whatever the spaces between them.
    const edits: { out: string; in: string }[] = [];
    let near = false;
    for (const { how, text } of diff(ownOf(run.now, run.fixed), ownOf(run.changed, run.fixed))) {
      const blank = text.trim() === "";
      if (how !== "same" && !blank && !near) edits.push({ out: "", in: "" });
      if (!blank) near = how !== "same";
      const last = near ? edits.at(-1) : undefined;
      if (last !== undefined && how !== "in") last.out += text;
      if (last !== undefined && how !== "out") last.in += text;
    }
    const longest = (how: "out" | "in") => edits.map((one) => oneLine(one[how])).sort((a, b) => b.length - a.length)[0] ?? "";
    const [added, removed] = [longest("in"), longest("out")];
    const more = edits.length < 2 ? "" : ` and ${edits.length - 1} more ${edits.length === 2 ? "edit" : "edits"}`;
    parts.push(added !== "" ? `Added “${cut(added, 70)}”${more}` : removed !== "" ? `Took out “${cut(removed, 70)}”${more}` : "Changed the spacing");
  }
  if (run.now.model !== run.changed.model) parts.push(`${modelName(run.now.model)} to ${modelName(run.changed.model)}`);
  return parts.join(", ");
}
const sameWords = (a: Version, b: Version) => a.core.trim() === b.core.trim() && a.added.trim() === b.added.trim();
export const sameVersion = (a: Version, b: Version): boolean => sameWords(a, b) && a.model === b.model;
/** A version's instructions as the teammate reads them: its own, then the additions under their heading. */
export function told({ core, added }: Version): string {
  if (added.trim() === "") return core;
  const more = `## Additional instructions\n\n${added}`;
  return core.trim() === "" ? more : `${core}\n\n${more}`;
}

export const summaryOf = (run: Run): Summary => ({
  id: run.id,
  worker: run.worker,
  at: run.at,
  change: changeWords(run),
  counts: countsOf(run),
  broke: worstFirst(run.tests).filter((test) => resultOf(test) === "worse").map((test) => cut(oneLine(test.request), 90)),
  silent: silent(run),
  ...progress(run),
  beat: run.beat,
  stopped: run.stopped,
  outcome: run.outcome,
  version: run.version,
});

/** The lines taken out and put in, whole. */
function changedLines(run: Run): string[] {
  const [before, after] = [run.now, run.changed].map((one) => ownOf(one, run.fixed).split("\n").map((line) => line.trimEnd()));
  const only = (these: string[], those: string[], sign: string) => these.filter((line) => line !== "" && !those.includes(line)).map((line) => `${sign} ${line}`);
  const lines = [...only(before!, after!, "-"), ...only(after!, before!, "+")];
  if (lines.length === 0) return before!.join("\n") === after!.join("\n") ? [] : ["", "Only the order or the spacing of its lines changed."];
  return ["", "~~~~diff", ...lines, "~~~~"];
}
/** A result to paste elsewhere, in Markdown. */
export function markdown(run: Run): string {
  const lines = [`# ${run.name}: ${titleOf(run)}`, "", `Change: ${changeWords(run)}`, `Tested ${new Date(run.at).toISOString().slice(0, 10)}${run.outcome === null ? "" : `, ${OUTCOME[run.outcome]}`}`, ...changedLines(run)];
  for (const test of worstFirst(run.tests)) {
    lines.push("", `## ${VERDICT[resultOf(test)]}: ${cut(oneLine(test.request), 90)}`, "");
    if (test.call !== null) lines.push(`Your call. The checks said: ${VERDICT[verdictOf(test)].toLowerCase()}.`, "");
    lines.push("| Check | Now | With the change |", "| --- | --- | --- |");
    test.checks.forEach((check, at) => {
      const [now, changed] = [tally(test.now, at), tally(test.changed, at)];
      lines.push(`| ${checkWords(check).replace(/\|/g, "\\|")} | ${now.met} of ${now.of} | ${changed.met} of ${changed.of} |`);
    });
    const pair = tellingPair(test);
    for (const [side, title] of [["now", "Now"], ["changed", "With the change"]] as const) {
      const shown = test[side].find((one) => one.n === pair && one.text !== null);
      if (shown !== undefined) lines.push("", `**${title}, answer ${shown.n + 1} of ${test[side].length}**`, "", ...shown.text!.split("\n").map((line) => `> ${line}`));
    }
  }
  return `${lines.join("\n")}\n`;
}

// ---- Changes to the record

export function problemWith(request: string, checks: readonly Check[], material = ""): string | undefined {
  if (request.trim() === "") return "Write the request first.";
  if (request.length > LONGEST.request) return `The request is over ${LONGEST.request.toLocaleString("en")} characters.`;
  if (material.length > LONGEST.material) return `The material is over ${LONGEST.material.toLocaleString("en")} characters. Keep the part the answer needs.`;
  if (checks.length === 0) return "Add at least one check, so there is something to compare.";
  if (checks.length > MOST.checks) return `A request can have ${MOST.checks} checks.`;
  for (const check of checks) {
    if (check.kind === "most" || check.kind === "least") {
      if (check.count === null || !Number.isInteger(check.count) || check.count < 1 || check.count > 10_000) return "A word count is a whole number from 1 to 10,000.";
    } else if (check.words.trim() === "") return "One of the checks is empty.";
    else if (check.words.length > LONGEST.words) return `A check is over ${LONGEST.words} characters.`;
  }
  return undefined;
}

export type Edit =
  | { readonly do: "save"; readonly saved: Omit<Saved, "at"> }
  | { readonly do: "remove"; readonly id: string }
  | { readonly do: "summary"; readonly summary: Summary }
  | { readonly do: "forget"; readonly id: string };
/** The record after `edit`. Throws `Refused` when it can't be made. */
export function apply(kept: Kept, edit: Edit, at: number): Kept {
  const next = (over: Partial<Kept>): Kept => ({ ...kept, ...over, version: kept.version + 1 });
  switch (edit.do) {
    case "save": {
      const problem = problemWith(edit.saved.request, edit.saved.checks, edit.saved.material);
      if (problem !== undefined) throw new Refused(problem);
      const before = kept.saved.find((one) => one.id === edit.saved.id);
      if (before === undefined && kept.saved.filter((one) => one.worker === edit.saved.worker).length >= MOST.requests) throw new Refused(`A teammate can have ${MOST.requests} saved requests. Remove one first.`);
      const saved: Saved = { ...edit.saved, at: before?.at ?? at };
      return next({ saved: before === undefined ? [...kept.saved, saved] : kept.saved.map((one) => (one.id === saved.id ? saved : one)) });
    }
    case "remove":
      return kept.saved.some((one) => one.id === edit.id) ? next({ saved: kept.saved.filter((one) => one.id !== edit.id) }) : kept;
    case "summary": {
      const before = kept.runs.find((one) => one.id === edit.summary.id);
      // Answers land side by side, so an older count can arrive after a newer one.
      if (before !== undefined && before.version >= edit.summary.version) return kept;
      return next({ runs: before === undefined ? [edit.summary, ...kept.runs] : kept.runs.map((one) => (one.id === edit.summary.id ? edit.summary : one)) });
    }
    case "forget":
      return kept.runs.some((one) => one.id === edit.id) ? next({ runs: kept.runs.filter((one) => one.id !== edit.id) }) : kept;
  }
}
/** The oldest results over what is kept for one teammate, but never the one last applied: it holds the only way back. */
export function tooMany(kept: Kept, worker: string): string[] {
  const runs = kept.runs.filter((one) => one.worker === worker).sort((a, b) => b.at - a.at);
  const applied = runs.find((one) => one.outcome === "applied");
  return runs
    .slice(MOST.runs)
    .filter((one) => one !== applied)
    .map((one) => one.id);
}

export type RunEdit =
  | ({ readonly do: "land"; readonly answer: Answer } & Omit<Job, "run" | "turn" | "n">)
  | { readonly do: "stop" }
  /** Go on: without the answers a model failed to give, with those only the judge failed on, and with `more` answers to one request. */
  | { readonly do: "resume"; readonly more?: string }
  | { readonly do: "call"; readonly test: string; readonly call: Call | null }
  | { readonly do: "outcome"; readonly outcome: Outcome };
/** A tested change after `edit`. */
export function change(run: Run, edit: RunEdit, at: number): Run {
  const next = (over: Partial<Run>): Run => ({ ...run, ...over, version: run.version + 1 });
  const tests = (id: string, make: (test: Tested) => Tested) => run.tests.map((test) => (test.id === id ? make(test) : test));
  switch (edit.do) {
    case "land":
      // The same answer written twice, by a test that was finished while it still ran: the first stands.
      if (run.tests.find((test) => test.id === edit.test)?.[edit.side].some((one) => one.n === edit.answer.n && one.again !== true) !== false) return run;
      return next({ beat: at, tests: tests(edit.test, (test) => ({ ...test, [edit.side]: [...test[edit.side].filter((one) => one.n !== edit.answer.n), edit.answer].sort((a, b) => a.n - b.n) })) });
    case "stop": {
      // More answers were extra: without the rest of them there is still a result.
      const extra = new Set(missing(run).map((job) => job.test));
      const had = (test: Tested) => test.more === true && extra.has(test.id) && SIDES.every((side) => test[side].length >= ROUNDS[0]);
      return next({ stopped: true, tests: run.tests.map((test) => (had(test) ? { ...test, more: false, enough: true } : test)) });
    }
    case "resume": {
      // An answer that was cut to be kept can't be judged from what is left of it.
      const given = (answers: readonly Answer[]) => answers.flatMap((one) => (!failed(one) ? [one] : one.text === null || one.text.length > LONGEST.answer ? [] : [{ ...one, again: true }]));
      return next({ stopped: false, turn: run.turn + 1, beat: at, tests: run.tests.map((test) => ({ ...test, now: given(test.now), changed: given(test.changed), more: test.more === true || test.id === edit.more, enough: test.enough === true && test.id !== edit.more && ![...test.now, ...test.changed].some(failed) })) });
    }
    case "call":
      return next({ tests: tests(edit.test, (test) => ({ ...test, call: edit.call })) });
    case "outcome":
      return next({ outcome: edit.outcome });
  }
}
/** A new test of `changed` against `now`, on `saved`. */
export function begin(input: Pick<Run, "id" | "worker" | "name" | "fixed" | "now" | "changed">, saved: readonly Saved[], at: number): Run {
  if (sameVersion(input.now, input.changed)) throw new Refused("Nothing is changed yet.");
  if (saved.length === 0) throw new Refused("Save a request first.");
  if (told(input.now).length > LONGEST.instructions * 2 || told(input.changed).length > LONGEST.instructions * 2) throw new Refused("These instructions are too long to test.");
  return {
    ...input,
    at,
    beat: at,
    stopped: false,
    turn: 0,
    outcome: null,
    version: 1,
    tests: saved.map(({ id, request, material, checks }) => ({ id, request, material, checks, now: [], changed: [], call: null })),
  };
}

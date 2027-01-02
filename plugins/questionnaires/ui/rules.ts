/**
 * The rules that make a questionnaire's answers trustworthy, as pure functions. The server applies
 * them and the screens read by them, so what is shown and what is stored are decided once.
 */

/** Yes, No and their like, for a form with a column for it beside the written answer. */
export const CHOICES = ["Yes", "No", "Partly", "N/A"] as const;
export type Choice = (typeof CHOICES)[number] | null;

/**
 * One way a question was asked. `after` is the question before it, kept only when this one means nothing
 * alone ("If yes, describe"). `under` is the heading it stood under, "" when it had none: the same words
 * under "At rest" and "In transit" ask for different things.
 */
export interface Wording {
  readonly says: string;
  readonly after: string | null;
  readonly under: string;
}
/** Where an answer comes from: words the user typed, or words found in one of their documents. */
export interface Source {
  readonly doc: string | null;
  readonly name: string;
  readonly words: string | null;
}
/** An approved answer. Its first wording is the question it is listed under. */
export interface Known {
  readonly id: string;
  readonly wordings: readonly Wording[];
  readonly choice: Choice;
  readonly answer: string;
  readonly owner: string;
  readonly source: Source | null;
  /** The last day it may be used without another look, as YYYY-MM-DD. */
  readonly reviewBy: string;
  /** Goes up when the answer or the choice changes. */
  readonly version: number;
  readonly at: number;
  /** Its source's words are no longer in the document. */
  readonly lost: boolean;
  readonly past: readonly { readonly version: number; readonly choice: Choice; readonly answer: string; readonly at: number }[];
}
export interface DocumentLine {
  readonly id: string;
  readonly name: string;
  readonly length: number;
  readonly at: number;
}
export interface Library {
  readonly answers: readonly Known[];
  readonly documents: readonly DocumentLine[];
  /** What the last approval used, offered for the next. */
  readonly owner: string;
  readonly months: number;
  readonly sample: boolean;
}
export const EMPTY: Library = { answers: [], documents: [], owner: "", months: 12, sample: false };

export interface Quote {
  readonly doc: string;
  readonly name: string;
  readonly before: string;
  readonly words: string;
  readonly after: string;
}
/**
 * - `todo`: nobody has looked for an answer yet.
 * - `gap`: nothing found.
 * - `match`: a library answer to what may be the same question.
 * - `draft`: words that nobody has approved.
 * - `ready`: approved, by the user here or earlier for the library.
 */
export type Status = "todo" | "gap" | "match" | "draft" | "ready";
export interface Beside {
  readonly name: string;
  readonly text: string;
}
export interface Item {
  readonly id: string;
  readonly tab: number;
  /** Its row in the original, from 0. */
  readonly row: number;
  /** The heading it stands under, after its sheet's name when the form has several. */
  readonly section: string;
  readonly question: string;
  readonly before: string | null;
  /** What the form says beside it, in columns of its own: the evidence it wants, a tier. */
  readonly also: readonly Beside[];
  readonly status: Status;
  /** Who wrote what `answer` says. */
  readonly by: "library" | "model" | "user" | "reply" | null;
  readonly choice: Choice;
  readonly answer: string;
  /** The library answer it uses, at the version it used. */
  readonly from: { readonly id: string; readonly version: number } | null;
  readonly quotes: readonly Quote[];
  /** What the documents don't say, in the model's words. */
  readonly missing: string | null;
  /** With no answer found: the library answer nearest in subject, for the user to judge. */
  readonly near: string | null;
  /** The last look failed. */
  readonly failed: boolean;
  /** Library answers the user said are for another question. */
  readonly not: readonly string[];
  readonly approvedAt: number | null;
  readonly sent: { readonly choice: Choice; readonly answer: string } | null;
  /** The library version whose change the user has already dealt with here; 0 for a removal. */
  readonly seen: number | null;
}
export interface Columns {
  readonly question: number;
  /** The Yes/No column, when the form has one. */
  readonly choice: number | null;
  readonly answer: number | null;
}
export interface Tab {
  readonly name: string;
  readonly columns: Columns;
  /** The rows whose Yes/No cell takes words too, by their place in the sheet. */
  readonly loose: readonly number[];
}
export interface Questionnaire {
  readonly id: string;
  readonly name: string;
  readonly customer: string;
  readonly due: string | null;
  readonly at: number;
  readonly sentAt: number | null;
  /** The name of the Excel file it came in, when that is kept for writing the answers into. */
  readonly file: string | null;
  readonly tabs: readonly Tab[];
  readonly items: readonly Item[];
  /** What the user took off the form, to put back. */
  readonly removed: readonly Item[];
  /** The look for answers under way. `beat` moves as it goes, so one that died is told apart. */
  readonly run: { readonly id: string; readonly beat: number } | null;
}

/** In characters, but for `wordings` and `past`: how many ways of asking one answer holds, and how many earlier versions. */
export const LONGEST = { question: 2_000, answer: 6_000, name: 120, wordings: 12, past: 20, beside: 300 } as const;
/** How many of each one user may hold (`items`: questions on one questionnaire), and the characters of one `document`. */
export const MOST = { answers: 1_000, items: 600, questionnaires: 100, documents: 40, document: 400_000 } as const;
/** A look that hasn't moved for this long has died with its server. */
const DEAD = 3 * 60_000;

/** A refusal in words for the user. */
export class Refused extends Error {}

// ── Words ───────────────────────────────────────────────────────────────────

/** `Q12:`, `3.`, `1.2.3 Do`, `a)` and `(iv)` before a question say where it stands, not what it asks. A bare "5 years" or "Q1 2026" stays. */
const NUMBERING = /^\s*(?:[Qq](?:uestion)?\s*\d+[.:)](?=\s)|\d+(?:\.\d+)*[.:)](?=\s)|\d+(?:\.\d+)+(?=\s+\p{Lu})|\(?[A-Za-z]\)|\(?[ivx]+\))\s*/u;
/** Punctuation that is part of a number: 0.5, 0-5, 24/7, and the sign or point before one. The rest is dropped. */
const CUT = /((?<=\d)[.,:/-](?=\d)|(?<![^\s(-])[-.](?=[\d\p{Sc}.]))|[^\p{L}\p{M}\p{N}\p{Sc}\p{Sm}%#]/gu;
/** A question without what doesn't change its meaning: numbering, case, spacing, punctuation. */
export const plain = (text: string): string =>
  text
    .normalize("NFKC")
    .replace(NUMBERING, "")
    .replace(NUMBERING, "")
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/(?<=\d)\s*-\s*(?=\d)/g, "-")
    .replace(CUT, (_, kept?: string) => kept ?? " ")
    .replace(/ +/g, " ")
    .trim();

/** Whether a question may not be understood without the one before it. When in doubt it is: that costs a yes, and the other way sends a wrong answer. */
export function leans(question: string): boolean {
  const words = plain(question).split(" ");
  const text = words.join(" ");
  if (words.length < 4 || /^if (yes|no|so|not|applicable|you answered)\b/.test(text) || /\b(above|previous|preceding)\b/.test(text)) return true;
  // "IT" is a department, unless the whole question is in capitals.
  if (/\b(this|these|those|they|them|it|its)\b/.test(/\p{Ll}/u.test(question) ? plain(question.replace(/\bIT\b/g, "")) : text)) return true;
  return /^(please )?(describe|explain|provide|specify|attach|list|give|add|include)\b/.test(text) && /\b(details?|evidence|this|it|these|they|comments?|copy|reasons?|examples?|how|why)\b/.test(text);
}
export const wordingOf = (question: string, before: string | null, under = ""): Wording => ({ says: question.trim(), after: leans(question) ? (before?.trim() ?? "") : null, under: under.trim() });
export const askedBy = (item: Pick<Item, "question" | "before" | "section">): Wording => wordingOf(item.question, item.before, item.section);
const sameUnder = (a: Wording, b: Wording): boolean => plain(a.under) === plain(b.under);
const sameWords = (a: Wording, b: Wording): boolean => plain(a.says) === plain(b.says) && (a.after === null) === (b.after === null) && plain(a.after ?? "") === plain(b.after ?? "");
const repeats = (a: Wording, b: Wording): boolean => sameWords(a, b) && sameUnder(a, b);
/** One that leans on a question nobody knows is never the same as another. */
const stands = (one: Wording): boolean => one.after === null || plain(one.after) !== "";

/** Compares answers as a reader does: spacing at line ends isn't a change. */
const tidy = (text: string): string => text.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim();
const sameAnswer = (a: { choice: Choice; answer: string }, b: { choice: Choice; answer: string }): boolean => a.choice === b.choice && tidy(a.answer) === tidy(b.answer);
export const isBlank = (it: { choice: Choice; answer: string }): boolean => it.choice === null && tidy(it.answer) === "";

/** Scripts that write words with nothing between them, where a sentence may start beside a letter. */
const UNSPACED = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Thai}]/u;
/** Where `words` stand in `text` as whole words, letting spacing, quote marks and dashes differ. */
export function findWords(text: string, words: string): { start: number; end: number } | undefined {
  const wanted = words.trim().split(/\s+/).filter(Boolean);
  if (wanted.length === 0) return undefined;
  const pattern = wanted
    .map((word) =>
      word
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/['‘’]/g, "['‘’]")
        .replace(/["“”]/g, '["“”]')
        .replace(/[-‐‑–—]/g, "[-‐‑–—]"),
    )
    .join("\\s+");
  const found = new RegExp(UNSPACED.test(words) ? pattern : `(?<![\\p{L}\\p{N}])${pattern}(?![\\p{L}\\p{N}])`, "iu").exec(text);
  return found === null ? undefined : { start: found.index, end: found.index + found[0].length };
}
/** Fewer words than this could stand in any document. */
const SHORTEST = 12;
/** The quote as it stands in the document, with a little of what is around it; undefined when it isn't there. */
export function quoteFrom(document: { id: string; name: string; text: string }, words: string): Quote | undefined {
  if (words.trim().length < SHORTEST) return undefined;
  const at = findWords(document.text, words);
  if (at === undefined) return undefined;
  const { text } = document;
  return { doc: document.id, name: document.name, before: text.slice(Math.max(0, at.start - 160), at.start), words: text.slice(at.start, at.end), after: text.slice(at.end, at.end + 160) };
}

const ABSOLUTE = /\b(all|always|never|every|any|only|fully|entirely|guarantees?d?|none|at all times|real[- ]time|immediately)\b/gi;
/** Numbers, standards and absolute words an answer states that its quotes don't: the usual way a true quote ends up under too big a claim. */
export function beyond(answer: string, quotes: readonly Quote[]): string[] {
  const held = quotes.map((quote) => quote.words).join(" ").toLowerCase();
  const claims = [...(answer.match(/\b(?=[\w.-]*\d)[\w.-]*\w%?/g) ?? []), ...(answer.match(/\b[A-Z]{2,}s?\b/g) ?? []), ...(answer.match(ABSOLUTE) ?? [])];
  const has = (claim: string) => new RegExp(`(^|[^\\p{L}\\p{N}])${claim.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|[^\\p{L}\\p{N}])`, "u").test(held);
  return [...new Set(claims.filter((claim) => !has(claim)).map((claim) => claim.trim()))].slice(0, 6);
}

// ── Dates ───────────────────────────────────────────────────────────────────

const two = (n: number) => String(n).padStart(2, "0");
export const dayOf = (at: Date): string => `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
/** The day `months` after `day`, the last of its month when that month is shorter. */
export function later(day: string, months: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  const last = new Date(year, month - 1 + months + 1, 0);
  return dayOf(new Date(last.getFullYear(), last.getMonth(), Math.min(date, last.getDate())));
}
export const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && dayOf(new Date(`${text}T12:00:00`)) === text;

// ── The library ─────────────────────────────────────────────────────────────

/** Why an answer mustn't be used without another look. */
export const needsReview = (known: Known, today: string): "date" | "source" | null => (known.lost ? "source" : known.reviewBy < today ? "date" : null);

const findBy = (library: Pick<Library, "answers">, wording: Wording, fits: (one: Wording) => boolean): Known | undefined =>
  stands(wording) ? library.answers.find((known) => known.wordings.some((one) => sameWords(one, wording) && fits(one))) : undefined;
/** The answer to these words under this very heading. */
export const findExact = (library: Pick<Library, "answers">, wording: Wording): Known | undefined => findBy(library, wording, (one) => sameUnder(one, wording));
/** The same heading, where a form of several sheets put the sheet's name before it: "Security · Access" and "Access". */
const sameHeading = (a: Wording, b: Wording): boolean => {
  const [short, long] = [a.under, b.under].map((under) => under.split(" · ").map(plain)).sort((one, other) => one.length - other.length) as [string[], string[]];
  return short.join("") !== "" && short.join("\n") === long.slice(long.length - short.length).join("\n");
};
/** The answer that may be used without asking: to these words under this heading, else to these words on their own. */
export const findKnown = (library: Pick<Library, "answers">, wording: Wording): Known | undefined => findExact(library, wording) ?? findBy(library, wording, (one) => sameHeading(one, wording)) ?? findBy(library, wording, (one) => plain(one.under) === "");
/** The wording of an answer nearest to a question, for reading the two side by side. */
export const wordingFor = (known: Known, question: string): Wording => known.wordings.find((one) => plain(one.says) === plain(question)) ?? known.wordings[0]!;

const withKnown = (library: Library, known: Known): Library => ({ ...library, answers: library.answers.some((one) => one.id === known.id) ? library.answers.map((one) => (one.id === known.id ? known : one)) : [known, ...library.answers] });

export interface Kept {
  readonly id: string;
  readonly wordings: readonly Wording[];
  readonly choice: Choice;
  readonly answer: string;
  readonly owner: string;
  readonly source: Source | null;
  readonly reviewBy: string;
}
/** Keep an approved answer: a new one, or a change to the one with its id, which goes up a version when what it says changes. */
export function keep(library: Library, kept: Kept, now: number): Library {
  if (isBlank(kept)) throw new Refused("Write an answer first.");
  const wordings = kept.wordings.filter((one, at, all) => plain(one.says) !== "" && !all.slice(0, at).some((other) => repeats(other, one)));
  if (wordings.length === 0) throw new Refused("Write the question first.");
  if (!isDay(kept.reviewBy)) throw new Refused("Choose a review date.");
  const taken = library.answers.find((known) => known.id !== kept.id && wordings.some((one) => findExact({ answers: [known] }, one) !== undefined));
  if (taken !== undefined) throw new Refused(`The library already answers “${taken.wordings[0]!.says}”. Change that answer instead.`);
  const before = library.answers.find((known) => known.id === kept.id);
  if (before === undefined && library.answers.length >= MOST.answers) throw new Refused(`The library holds ${MOST.answers} answers. Remove some first.`);
  const answer = tidy(kept.answer);
  const changed = before !== undefined && !sameAnswer(before, kept);
  const sameSource = before !== undefined && before.source?.doc === kept.source?.doc && before.source?.words === kept.source?.words;
  return {
    ...withKnown(library, {
      id: kept.id,
      // Past the most it holds, the first and the latest stay.
      wordings: [wordings[0]!, ...wordings.slice(1).slice(1 - LONGEST.wordings)],
      choice: kept.choice,
      answer,
      owner: kept.owner.trim(),
      source: kept.source,
      reviewBy: kept.reviewBy,
      version: before === undefined ? 1 : before.version + (changed ? 1 : 0),
      at: before === undefined || changed ? now : before.at,
      lost: sameSource ? before.lost : false,
      past: before === undefined ? [] : changed ? [{ version: before.version, choice: before.choice, answer: before.answer, at: before.at }, ...before.past].slice(0, LONGEST.past) : before.past,
    }),
    owner: kept.owner.trim(),
  };
}
/** "Still right": usable again from today. Words that left the document stop being its source. */
export function renew(library: Library, ids: readonly string[], today: string): Library {
  const until = later(today, library.months);
  return { ...library, answers: library.answers.map((known) => (ids.includes(known.id) ? { ...known, reviewBy: known.reviewBy > until ? known.reviewBy : until, lost: false, source: known.lost && known.source !== null ? { doc: null, name: known.source.name, words: null } : known.source } : known)) };
}
/** Mark the answers whose source is `document` by whether their words are still in it. Without a text, the document is gone. */
export const recheck = (library: Library, document: string, text: string | undefined): Library => ({
  ...library,
  answers: library.answers.map((known) => (known.source?.doc !== document || known.source.words === null ? known : { ...known, lost: text === undefined || findWords(text, known.source.words) === undefined })),
});

// ── A questionnaire ─────────────────────────────────────────────────────────

export const FRESH = { status: "todo", by: null, choice: null, answer: "", from: null, quotes: [], missing: null, near: null, failed: false, not: [], approvedAt: null, sent: null, seen: null } as const satisfies Partial<Item>;

/** Fill what the library answers word for word. It waits for the user's yes when it is past its review, and when the same words stand under another heading, in the library or on this form. */
export function fillKnown(items: readonly Item[], library: Library, today: string): Item[] {
  const places = new Map<string, Set<string>>();
  for (const item of items) {
    const words = plain(item.question);
    places.set(words, (places.get(words) ?? new Set()).add(plain(item.section)));
  }
  return items.map((item) => {
    if (item.status !== "todo") return item;
    const wording = askedBy(item);
    const left = { answers: library.answers.filter((one) => !item.not.includes(one.id)) };
    const sure = findKnown(left, wording);
    const known = sure ?? findBy(left, wording, () => true);
    if (known === undefined) return item;
    const once = places.get(plain(item.question))!.size === 1 || (item.section !== "" && findExact(left, wording) !== undefined);
    return { ...item, status: sure !== undefined && once && needsReview(known, today) === null ? "ready" : "match", by: "library", choice: known.choice, answer: known.answer, from: { id: known.id, version: known.version }, failed: false };
  });
}

export type Standing = Status | "changed";
/** How an item stands against the library as it is now: an approved one falls back to `changed` when what it rests on moved. */
export function standing(item: Item, library: Pick<Library, "answers">, today: string): Standing {
  if (item.status !== "ready" || item.from === null) return item.status;
  const known = library.answers.find((one) => one.id === item.from!.id);
  if (known === undefined) return item.by === "library" && item.seen !== 0 ? "changed" : "ready";
  if (known.version !== item.from.version && item.seen !== known.version) return "changed";
  return item.by === "library" && needsReview(known, today) !== null ? "changed" : "ready";
}

/** What was sent and has changed in the library since, until the user has dealt with it. */
export function changedSince(item: Item, library: Pick<Library, "answers">): { now: Known | null } | null {
  if (item.sent === null || item.from === null) return null;
  const known = library.answers.find((one) => one.id === item.from!.id);
  if (known === undefined) return item.seen === 0 ? null : { now: null };
  return known.version === item.from.version || item.seen === known.version || sameAnswer(known, item.sent) ? null : { now: known };
}

export const isRunning = (questionnaire: Pick<Questionnaire, "run">, now: number): boolean => questionnaire.run !== null && now - questionnaire.run.beat < DEAD;

export interface Tally {
  readonly total: number;
  readonly ready: number;
  /** Waiting for the user's yes: matches, drafts, and answers whose library entry moved. */
  readonly check: number;
  readonly gaps: number;
  readonly todo: number;
}
export function tally(items: readonly Item[], library: Pick<Library, "answers">, today: string): Tally {
  const count = { total: items.length, ready: 0, check: 0, gaps: 0, todo: 0 };
  for (const item of items) {
    const now = standing(item, library, today);
    count[now === "ready" ? "ready" : now === "gap" ? "gaps" : now === "todo" ? "todo" : "check"] += 1;
  }
  return count;
}

const change = (questionnaire: Questionnaire, id: string, next: (item: Item) => Item): Questionnaire => {
  if (questionnaire.sentAt !== null) throw new Refused("This was marked as sent. Reopen it to change an answer.");
  if (!questionnaire.items.some((item) => item.id === id)) throw new Refused("That question was removed.");
  return { ...questionnaire, items: questionnaire.items.map((item) => (item.id === id ? next(item) : item)) };
};

/** Words of the user's own, not approved yet. Written over an approved answer, they need approving again. */
export const write = (questionnaire: Questionnaire, id: string, words: { choice: Choice; answer: string }, by: "user" | "reply" = "user"): Questionnaire =>
  change(questionnaire, id, (item) => {
    if (by === "reply" && item.status !== "gap" && item.status !== "todo") throw new Refused("That question has an answer now.");
    if (sameAnswer(item, words)) return item;
    if (isBlank(words)) return { ...item, ...FRESH, status: "gap", by: "user", not: item.not, sent: item.sent };
    return { ...item, status: "draft", by, choice: words.choice, answer: words.answer, quotes: by === "reply" ? [] : item.quotes, missing: null, failed: false, approvedAt: null };
  });

export const approve = (questionnaire: Questionnaire, id: string, words: { choice: Choice; answer: string }, from: Item["from"], now: number): Questionnaire =>
  change(questionnaire, id, (item) => {
    if (isBlank(words)) throw new Refused("Write an answer first.");
    return { ...item, status: "ready", by: item.by === "library" && sameAnswer(item, words) ? "library" : "user", choice: words.choice, answer: tidy(words.answer), from, missing: null, failed: false, approvedAt: now, seen: from?.id === item.from?.id && from?.version === item.from?.version ? item.seen : null };
  });
/** The Yes or No that an approved answer went without. */
export const choose = (questionnaire: Questionnaire, id: string, choice: Choice, from: Item["from"]): Questionnaire =>
  change(questionnaire, id, (item) => {
    if (item.status !== "ready" || item.choice !== null) throw new Refused("This was answered in another window. Open it to change it.");
    return { ...item, choice, from, by: "user" };
  });
/** "Keep it as it is", when the library's answer moved on. */
export const keepAsIs = (questionnaire: Questionnaire, id: string, version: number): Questionnaire => change(questionnaire, id, (item) => ({ ...item, by: "user", seen: version }));
/** Take back an approval. The words stay, as a draft. */
export const reopen = (questionnaire: Questionnaire, id: string): Questionnaire => change(questionnaire, id, (item) => ({ ...item, status: "draft", approvedAt: null }));
/** "Not the same question": never offer that answer here again, and look once more. */
export const refuse = (questionnaire: Questionnaire, id: string): Questionnaire =>
  change(questionnaire, id, (item) => (item.status !== "match" || item.from === null ? item : { ...item, ...FRESH, sent: item.sent, not: [...new Set([...item.not, item.from.id])] }));
/** Look again: only for one nobody has answered. */
export const again = (questionnaire: Questionnaire, id: string): Questionnaire => change(questionnaire, id, (item) => (item.status === "gap" || (item.status === "draft" && item.by === "model") ? { ...item, ...FRESH, sent: item.sent, not: item.not } : item));
export const drop = (questionnaire: Questionnaire, id: string): Questionnaire => {
  change(questionnaire, id, (item) => item);
  if (questionnaire.items.length === 1) throw new Refused("This is its only question. Remove the questionnaire instead.");
  return { ...questionnaire, items: questionnaire.items.filter((item) => item.id !== id), removed: [...questionnaire.removed, questionnaire.items.find((item) => item.id === id)!] };
};
/** Back in its place on the form, with whatever answer it had. */
export function putBack(questionnaire: Questionnaire, id: string): Questionnaire {
  if (questionnaire.sentAt !== null) throw new Refused("This was marked as sent. Reopen it to change it.");
  const back = questionnaire.removed.filter((item) => item.id === id);
  return { ...questionnaire, items: [...questionnaire.items, ...back].sort((a, b) => a.tab - b.tab || a.row - b.row), removed: questionnaire.removed.filter((item) => item.id !== id) };
}

export type Found = { readonly kind: "match"; readonly known: Known } | { readonly kind: "draft"; readonly choice: Choice; readonly answer: string; readonly quotes: readonly Quote[]; readonly missing: string | null } | { readonly kind: "gap"; readonly missing: string | null; readonly near?: string } | { readonly kind: "failed" };
/** Put down what a look found, for run `run`. Anything the user has touched since stays theirs. */
export function land(questionnaire: Questionnaire, run: string, found: ReadonlyMap<string, Found>, now: number): Questionnaire {
  if (questionnaire.run?.id !== run || questionnaire.sentAt !== null) return questionnaire;
  return {
    ...questionnaire,
    run: { id: run, beat: now },
    items: questionnaire.items.map((item) => {
      const it = found.get(item.id);
      if (it === undefined || item.status !== "todo") return item;
      if (it.kind === "failed") return { ...item, failed: true };
      if (it.kind === "gap") return { ...item, status: "gap", missing: it.missing, near: it.near ?? null, failed: false };
      if (it.kind === "match") return { ...item, status: "match", by: "library", choice: it.known.choice, answer: it.known.answer, from: { id: it.known.id, version: it.known.version }, failed: false };
      return { ...item, status: "draft", by: "model", choice: it.choice, answer: it.answer, quotes: it.quotes, missing: it.missing, failed: false };
    }),
  };
}

/** Put a library answer the user picked before them, as a match they still have to approve. */
export function pick(questionnaire: Questionnaire, library: Library, item: string, answer: string): Questionnaire {
  return change(questionnaire, item, (one) => {
    const known = library.answers.find((entry) => entry.id === answer);
    if (one.status === "ready") throw new Refused("That question has an answer now.");
    if (known === undefined) throw new Refused("That answer is no longer in the library.");
    return { ...one, ...FRESH, not: one.not.filter((id) => id !== answer), sent: one.sent, status: "match", by: "library", choice: known.choice, answer: known.answer, from: { id: known.id, version: known.version } };
  });
}

/** Freeze it as sent: what goes out is what was approved, and nothing else. */
export function send(questionnaire: Questionnaire, library: Library, today: string, now: number): Questionnaire {
  if (questionnaire.sentAt !== null) return questionnaire;
  return { ...questionnaire, run: null, sentAt: now, items: questionnaire.items.map((item) => ({ ...item, sent: standing(item, library, today) === "ready" ? { choice: item.choice, answer: item.answer } : null })) };
}

// ── Finding what is close ───────────────────────────────────────────────────

/** Words forms use for one thing. Each group counts as its first. */
const ALIKE = [
  ["mfa", "2fa", "multifactor", "twofactor", "totp"],
  ["sso", "saml", "oidc", "signon"],
  ["pentest", "penetration"],
  ["encrypt", "aes", "tls", "ssl", "cryptograph"],
  ["backup", "restore", "recover", "disaster", "rpo", "rto"],
  ["breach", "incident"],
  ["vendor", "supplier", "subprocessor", "thirdparty", "subcontractor"],
  ["staff", "employee", "personnel", "worker"],
  ["delete", "erase", "erasure", "destroy", "destruction", "dispose", "disposal", "purge"],
  ["retain", "retention", "keep"],
  ["patch", "vulnerabilit"],
  ["log", "audit", "monitor"],
  ["location", "region", "residency", "host", "datacent"],
];
const COMMON = new Set("a an and are as at be by can do does for from has have how if in is it its of on or our please that the their there this to us we what when where which who will with you your any describe provide explain yes no".split(" "));
const stem = (word: string): string => word.replace(/(ations?|ing|ies|ied|ed|es|s|ion|al|ment)$/, "");
const heads = new Map(ALIKE.flatMap((group) => group.map((word) => [stem(word), group[0]!] as const)));
const keysOf = (text: string): string[] =>
  plain(text.replace(/multi[- ]factor/gi, "multifactor").replace(/two[- ]factor/gi, "twofactor").replace(/third[- ]part(y|ies)/gi, "thirdparty").replace(/sign[- ]on/gi, "signon"))
    .split(" ")
    .filter((word) => word.length > 1 && !COMMON.has(word))
    .map((word) => heads.get(stem(word)) ?? stem(word));

/** For each question, the entries that share words with it, best first: rarer words count for more. */
function rank(entries: readonly { readonly text: string }[], questions: readonly string[]): { at: number; score: number }[][] {
  const keys = entries.map((entry) => new Set(keysOf(entry.text)));
  const seen = new Map<string, number>();
  for (const set of keys) for (const key of set) seen.set(key, (seen.get(key) ?? 0) + 1);
  return questions.map((question) => {
    const wanted = [...new Set(keysOf(question))];
    return keys
      .map((set, at) => ({ at, score: wanted.reduce((sum, key) => sum + (set.has(key) ? Math.log(1 + entries.length / seen.get(key)!) : 0), 0) / Math.sqrt(8 + set.size) }))
      .filter((one) => one.score > 0)
      .sort((a, b) => b.score - a.score);
  });
}
/** The library answers closest to some words, best first, for the user to pick from. */
export function searchLibrary(answers: readonly Known[], words: string, most: number): Known[] {
  const entries = answers.map((one) => ({ text: [...one.wordings.map((wording) => `${wording.says} ${wording.under}`), one.answer].join("\n") }));
  return rank(entries, [words])[0]!.slice(0, most).map(({ at }) => answers[at]!);
}
/** The entries closest to `questions` by their rarer shared words, within `budget` characters. Each question gets its best first; when everything fits, everything is taken. */
export function closest<T extends { readonly text: string }>(entries: readonly T[], questions: readonly string[], budget: number): T[] {
  const size = entries.reduce((sum, entry) => sum + entry.text.length, 0);
  if (size <= budget) return [...entries];
  const ranked = rank(entries, questions);
  const taken = new Set<number>();
  let left = budget;
  for (let place = 0; ranked.some((list) => place < list.length); place += 1)
    for (const list of ranked) {
      const one = list[place];
      if (one === undefined || taken.has(one.at) || entries[one.at]!.text.length > left) continue;
      taken.add(one.at);
      left -= entries[one.at]!.text.length;
    }
  return [...taken].sort((a, b) => a - b).map((at) => entries[at]!);
}

/** A document in pieces of a few paragraphs, for `closest`. */
export function pieces(text: string, size = 900): string[] {
  const out: string[] = [];
  let held = "";
  for (const paragraph of text.split(/\n\s*\n|\n(?=\[page \d+)/).flatMap((one) => one.match(new RegExp(`[\\s\\S]{1,${size * 2}}`, "g")) ?? [])) {
    if (held !== "" && held.length + paragraph.length > size) {
      out.push(held);
      held = "";
    }
    held = held === "" ? paragraph : `${held}\n\n${paragraph}`;
  }
  return held.trim() === "" ? out : [...out, held];
}

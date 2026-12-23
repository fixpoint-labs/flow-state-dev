/**
 * What a review is and every way it can change. Pure, and shared: the screen applies a change at
 * once and the server applies the same one when it stores it.
 *
 * The one promise: a new version is the old one plus named changes. What isn't in a change is the
 * same text, byte for byte, and which comment a change belongs to is worked out here from where
 * the comment's words stand, not taken from the model's word.
 */
import { cut, parse } from "./markdown";

/** A change the user asked for that can't be made, in words for the user. */
export class Refused extends Error {}

export interface Change {
  readonly id: string;
  readonly before: string;
  readonly after: string;
  /** The comments whose own words it changed, or that it adds to right where they stand. */
  readonly on: readonly string[];
  /** The comments the reviser says it was for, though it is on other words. Shown, never taken for granted. */
  readonly says: readonly string[];
  /** It holds a change nobody asked for as well, made to the same words in another round. */
  readonly mixed: boolean;
  /** The user's own edit. */
  readonly yours: boolean;
  /** Undone: the text before stands. */
  readonly out: boolean;
  /** One nobody asked for, which the user looked at and keeps. */
  readonly kept: boolean;
}
/** A change as it is found, before it is numbered. */
type Fresh = Omit<Change, "id" | "out" | "kept" | "yours">;
export type Part = string | Change;
export interface Block {
  readonly id: string;
  readonly parts: readonly Part[];
  /** The line breaks after it, as long as `next` is what follows it. */
  readonly gap: string;
  readonly next: string | null;
}
/** Words in one version: from a character of one paragraph to a character of the same or a later one, counted as they are read. */
export interface Span {
  readonly block: string;
  readonly from: number;
  readonly last: string;
  readonly to: number;
}
export type Outcome = "changed" | "unchanged" | "needs_info" | "missing";
export interface Comment {
  readonly id: string;
  /** The version its words are in. */
  readonly version: number;
  /** Its words, or null for the whole document. */
  readonly span: Span | null;
  /** The words as they were. With no `span`, words that are gone since; empty for a comment on the whole document. */
  readonly quote: string;
  readonly talk: readonly { readonly by: "you" | "reviser"; readonly text: string }[];
  readonly state: "draft" | "sent" | "answered" | "accepted";
  readonly outcome: Outcome | null;
}
export interface Version {
  readonly n: number;
  readonly at: number;
  readonly blocks: readonly Block[];
}
export interface Waiting {
  readonly round: string;
  readonly request: string;
  readonly since: number;
}
/** Where a document came from, so opening it twice opens one review. */
export interface Source {
  readonly kind: string;
  readonly id: string;
}
export interface Review {
  readonly id: string;
  readonly title: string;
  /** Who wrote the first version, by name. */
  readonly by: string;
  readonly source: Source | null;
  /** What was asked for when it was first written. */
  readonly brief: string;
  readonly versions: readonly Version[];
  readonly comments: readonly Comment[];
  readonly waiting: Waiting | null;
  readonly trouble: string | null;
  /** The approved version, which no later round touches. */
  readonly approved: { readonly n: number; readonly at: number } | null;
  readonly at: number;
  /** Counts up with every stored change. */
  readonly rev: number;
}

/**
 * What a review holds at most. Text and `brief` are in characters: the whole document goes to a model with every
 * round, and one of this size still comes back in well under a minute. `comments` counts unsent ones, which go in
 * one round. `versions` and `reviews` keep a stored review and the list quick to read. `quote` is a comment's words.
 */
export const MOST = { text: 60_000, comment: 2_000, title: 120, comments: 60, versions: 20, reviews: 300, brief: 4_000, quote: 1_000 } as const;

export const isChange = (part: Part): part is Change => typeof part !== "string";
const read = (part: Part): string => (isChange(part) ? (part.out ? part.before : part.after) : part);
/** A paragraph's source as it stands. */
export const textOf = (block: Block): string => block.parts.map(read).join("");
/** A paragraph's source before this version's changes. */
const baseOf = (block: Block): string => block.parts.map((part) => (isChange(part) ? part.before : part)).join("");
const hasText = (block: Block): boolean => textOf(block).trim() !== "";
/** Whether `gap` keeps `a` and `b` two paragraphs. */
function holds(a: string, gap: string, b: string): boolean {
  if (/\n[ \t]*\n/.test(gap)) return true;
  const cuts = cut(a + gap + b);
  return cuts.length === 2 && cuts[0]!.text === a;
}
/**
 * What stands between two paragraphs that follow each other: what always did, or, once something was
 * added, removed or became another kind between them, the least that keeps them apart in Markdown.
 */
function joint(one: Block, two: Block): string {
  const [a, b] = [textOf(one), textOf(two)];
  if (one.next === two.id && ((baseOf(one) === a && baseOf(two) === b) || holds(a, one.gap, b))) return one.gap;
  return parse(a).kind === "item" && parse(b).kind === "item" && holds(a, "\n", b) ? "\n" : "\n\n";
}
/** The whole document, as Markdown. */
export function documentOf(blocks: readonly Block[]): string {
  const there = blocks.filter(hasText);
  return there.map((block, at) => textOf(block) + (at === there.length - 1 ? "" : joint(block, there[at + 1]!))).join("").trim();
}
export const latest = (review: Review): Version => review.versions.at(-1)!;
export const versionOf = (review: Review, n: number): Version | undefined => review.versions.find((one) => one.n === n);
export const changesOf = (version: Version): Change[] => version.blocks.flatMap((block) => block.parts.filter(isChange));
/** Nobody asked for it: it is on no comment's words, and the reviser named no comment for it. */
export const isUnasked = (change: Change): boolean => !change.yours && (change.mixed || (change.on.length === 0 && change.says.length === 0));
export const isLocked = (review: Review): boolean => review.approved?.n === latest(review).n;
/** The last thing the user wrote in a comment. */
export const wordsOf = (comment: Comment): string => comment.talk.filter((one) => one.by === "you").at(-1)?.text ?? "";
export const isWhole = (comment: Comment): boolean => comment.span === null && comment.quote === "";
const linked = (review: Review, change: Change) => review.comments.filter((one) => change.on.includes(one.id) || change.says.includes(one.id));
/** The user hasn't dealt with it yet, so no later version may take it for granted. */
export const isOpen = (review: Review, change: Change): boolean => !change.out && !change.kept && (isUnasked(change) || linked(review, change).some((one) => one.state !== "accepted"));
/** The user said yes to it. */
export const isSettled = (review: Review, change: Change): boolean => change.kept || (!isUnasked(change) && !change.yours && linked(review, change).every((one) => one.state === "accepted"));

/** What still wants the user: answers not accepted, changes nobody asked for, and comments not sent. */
export function openOf(review: Review) {
  return {
    drafts: review.comments.filter((one) => one.state === "draft").length,
    answers: review.comments.filter((one) => one.state === "answered").length,
    unasked: changesOf(latest(review)).filter((one) => isUnasked(one) && isOpen(review, one)).length,
  };
}

/** A title from the text: its first heading, or its first words. */
export function titleOf(text: string): string {
  const blocks = cut(text).map((one) => parse(one.text));
  const first = blocks.find((one) => one.kind === "heading") ?? blocks.find((one) => one.plain.trim() !== "");
  const plain = (first?.plain ?? "").replace(/\s+/g, " ").trim();
  if (plain.length <= MOST.title) return plain || "Untitled";
  return `${plain.slice(0, MOST.title - 1).replace(/\s+\S*$/, "")}…`;
}
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function begin(input: { id: string; title?: string; text: string; by?: string; brief?: string; source?: Source }, at: number): Review {
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text === "") throw new Refused("There is no text to review.");
  if (text.length > MOST.text) throw new Refused(`This is ${text.length.toLocaleString("en")} characters long. The most a review can hold is ${MOST.text.toLocaleString("en")}.`);
  const blocks = cut(text).map((one, index, all) => ({ id: `p${index + 1}`, parts: [one.text], gap: one.gap, next: index === all.length - 1 ? null : `p${index + 2}` }));
  return {
    id: input.id, title: oneLine(input.title ?? "").slice(0, MOST.title) || titleOf(text), by: oneLine(input.by ?? "").slice(0, 80), source: input.source ?? null, brief: (input.brief ?? "").slice(0, MOST.brief),
    versions: [{ n: 1, at, blocks }], comments: [], waiting: null, trouble: null, approved: null, at, rev: 1,
  };
}

// --- Finding the changes between two texts -------------------------------------------------------

const SHORT = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|no|mr|mrs|ms|dr|st|inc|ltd|co|jr|sr|dept|est|fig|p|pp|[a-z])\.$/i;
/** A mark opened in one sentence and closed in the next would break if only one of them were undone. */
const balanced = (text: string) =>
  ["**", "__", "~~", "`"].every((mark) => (text.split(mark).length - 1) % 2 === 0) && (text.replace(/\*\*/g, "").split("*").length - 1) % 2 === 0 && text.split("[").length === text.split("]").length && text.split("(").length === text.split(")").length;
/** `text` in sentences, each with the space before it. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let held = "";
  for (const found of text.matchAll(/\s*[\s\S]+?(?:[.!?…]+["'”’)\]*_`]*(?=\s|$)|[。！？]|\n|$)/g)) {
    if (found[0] === "") continue;
    held += found[0];
    if (!SHORT.test(held.trimEnd()) && balanced(held)) {
      out.push(held);
      held = "";
    }
  }
  if (held !== "") out.push(held);
  // The space at the very end belongs to no sentence of its own.
  if (out.length > 1 && out.at(-1)!.trim() === "") out[out.length - 2] += out.pop()!;
  return out;
}

interface Edited {
  readonly before: string;
  readonly after: string;
}
type Raw = string | Edited;
const spaced = (text: string) => text.replace(/\s+/g, " ").trim();
const leadOf = (text: string) => /^\s*/.exec(text)![0];
/** Above this many comparisons, a paragraph is taken as changed whole. */
const COMPARE = 1_000_000;
/** The pieces of a table or of code that can change by themselves, or undefined when their number differs. */
function inPlace(before: string, after: string, between: RegExp, same: (a: string, b: string) => boolean): Raw[] | undefined {
  const a = before.split(between);
  const b = after.split(between);
  if (a.length !== b.length || a.some((one, at) => at % 2 === 1 && one !== b[at])) return undefined;
  return a.map((one, at): Raw => (same(one, b[at]!) ? one : { before: one, after: b[at]! })).filter((one) => one !== "");
}
/**
 * What turns `before` into `after`: by sentence in prose, by cell in a table, by line in code, and
 * whole where that can't be. What isn't in a change is `before`'s own text, and the changes' own
 * `before`s and the rest join to `before`. `spacing` says what becomes of a sentence that is only spaced
 * differently: "old" leaves it, "lines" changes it when its line breaks differ, "new" always.
 */
export function differences(before: string, after: string, spacing: "old" | "lines" | "new" = "old"): Raw[] {
  if (before === after) return [before];
  const whole = [{ before, after }];
  if (before.trim() === "" || after.trim() === "" || spaced(before) === spaced(after)) return whole;
  const was = parse(before);
  const now = parse(after);
  if (was.kind !== now.kind || was.kind === "rule") return whole;
  if (was.kind === "table") return inPlace(before, after, /((?<!\\)\||\n)/, (a, b) => (spacing === "new" ? a === b : spaced(a) === spaced(b))) ?? whole;
  if (was.kind === "code") return inPlace(before, after, /(\n)/, (a, b) => a === b) ?? whole;
  const mark = before.slice(0, was.prefix);
  if (mark !== after.slice(0, now.prefix)) return whole;
  const a = sentences(before.slice(was.prefix));
  const b = sentences(after.slice(now.prefix));
  if (a.length * b.length > COMPARE) return whole;
  const key = { old: spaced, lines: (one: string) => one.replace(/[ \t]+(?!\n|$)/g, " "), new: (one: string) => one }[spacing];
  const keys = [a.map(key), b.map(key)] as const;
  // A sentence that is first in only one of the two has no space before it there.
  const same = (i: number, j: number) => keys[0][i] === keys[1][j] || ((i === 0) !== (j === 0) && keys[0][i]!.trimStart() === keys[1][j]!.trimStart());
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) table[i]![j] = same(i, j) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out: Raw[] = mark === "" ? [] : [mark];
  let gone: string[] = [];
  let fresh: string[] = [];
  const flush = () => {
    if (gone.length === fresh.length) gone.forEach((one, at) => out.push({ before: one, after: fresh[at]! }));
    else out.push({ before: gone.join(""), after: fresh.join("") });
    gone = [];
    fresh = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      let kept = a[i]!;
      const lead = leadOf(kept);
      // The space between two sentences goes with the first one when that is cut, and comes with one put before it.
      if (gone.length > 0 && fresh.length === 0 && gone.length === i) {
        gone.push(lead);
        kept = kept.slice(lead.length);
      } else if (fresh.length > 0 && lead === "") fresh.push(leadOf(b[j]!) || " ");
      if (gone.length + fresh.length > 0) flush();
      out.push(kept);
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && table[i + 1]![j]! >= table[i]![j + 1]!)) gone.push(a[i++]!);
    else fresh.push(b[j++]!);
  }
  if (gone.length + fresh.length > 0) flush();
  return out;
}

type Traced = string | (Edited & Pick<Change, "on" | "says">);
/**
 * `parts` with `edits` made to their text as it stands. A change nothing touched stays itself, so it
 * keeps its comment, its mark and its undo; one that was changed again still starts from its own `before`.
 */
function edited(parts: readonly Part[], edits: readonly Traced[], make: (one: Fresh) => Change): Part[] {
  const olds = parts.filter((one) => one !== "");
  const news = edits.filter((one) => one !== "");
  const out: Part[] = [];
  /** The first `most` characters of a list's first piece, when that is unchanged text, or all of it when it isn't. */
  const take = <T extends object>(list: (string | T)[], most: number): string | T => {
    const first = list.shift()!;
    if (typeof first !== "string" || first.length <= most) return first;
    list.unshift(first.slice(most));
    return first.slice(0, most);
  };
  while (olds.length > 0 || news.length > 0) {
    const [old, fresh] = [olds[0], news[0]];
    if (typeof old === "string" && typeof fresh === "string") {
      const text = take(olds, fresh.length) as string;
      take(news, text.length);
      if (text !== "") out.push(text);
      continue;
    }
    // From where both stand level to where they do again.
    const held: Change[] = [];
    const made: Exclude<Traced, string>[] = [];
    let before = "";
    let after = "";
    let ahead = 0;
    do {
      if (ahead < 0 || (ahead === 0 && old !== undefined && isChange(old))) {
        const part = take(olds, ahead < 0 ? -ahead : Infinity);
        before += isChange(part) ? part.before : part;
        ahead += read(part).length;
        if (isChange(part)) held.push(part);
      } else {
        const one = take(news, ahead > 0 ? ahead : Infinity);
        after += typeof one === "string" ? one : one.after;
        ahead -= (typeof one === "string" ? one : one.before).length;
        if (typeof one !== "string") made.push(one);
      }
    } while (ahead !== 0);
    if (made.length === 0) out.push(...held);
    else if (before === after) out.push(before); // Changed back.
    else {
      const live = held.filter((one) => !one.out);
      const all = (key: "on" | "says") => [...new Set([...live, ...made].flatMap((one) => one[key]))];
      const on = all("on");
      out.push(make({ before, after, on, says: all("says").filter((one) => !on.includes(one)), mixed: live.some((one) => isUnasked(one) && !one.kept) || made.some((one) => one.on.length + one.says.length === 0) }));
    }
  }
  return out;
}

// --- Where a comment stands ----------------------------------------------------------------------

/** The words of `span` in `blocks`, one line. */
export function quoteOf(blocks: readonly Block[], span: Span): string {
  const start = blocks.findIndex((one) => one.id === span.block);
  const end = blocks.findIndex((one) => one.id === span.last);
  return oneLine(
    blocks
      .slice(start, end + 1)
      .map((block, at) => parse(textOf(block)).plain.slice(at === 0 ? span.from : 0, at === end - start ? span.to : undefined))
      .join(" "),
  );
}
/** `span` as it can be used on `blocks`: in order, inside the text, and holding at least one character. */
function checked(blocks: readonly Block[], span: Span): Span {
  const start = blocks.findIndex((one) => one.id === span.block);
  const end = blocks.findIndex((one) => one.id === span.last);
  if (start === -1 || end === -1 || end < start) throw new Refused("Those words aren't in the document any more.");
  const from = Math.min(span.from, parse(textOf(blocks[start]!)).plain.length);
  const to = Math.min(span.to, parse(textOf(blocks[end]!)).plain.length);
  if (start === end && to <= from) throw new Refused("Select some words to comment on.");
  return { ...span, from, to };
}
export const quoteFrom = (blocks: readonly Block[], span: Span) => quoteOf(blocks, span).slice(0, MOST.quote);
/** Where `quote` is in a paragraph, nearest to `near`, or the whole paragraph when it is gone. Lines may be broken elsewhere. */
function find(block: Block, quote: string, near: number): Span {
  const { plain } = parse(textOf(block));
  const words = quote.split(/\s+/).filter((one) => one !== "");
  const all = words.length === 0 ? [] : [...plain.matchAll(new RegExp(words.map((one) => one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "g"))];
  const best = all.sort((a, b) => Math.abs(a.index - near) - Math.abs(b.index - near))[0];
  return best === undefined ? { block: block.id, from: 0, last: block.id, to: plain.length } : { block: block.id, from: best.index, last: block.id, to: best.index + best[0].length };
}
/** The range of plain characters a change's text covers in its paragraph now. */
export function rangeOf(block: Block, change: string): { from: number; to: number } {
  const { from, plain } = parse(textOf(block));
  let source = 0;
  for (const part of block.parts) {
    const text = read(part);
    if (isChange(part) && part.id === change) {
      const start = from.findIndex((one) => one >= source);
      const end = from.findIndex((one) => one >= source + text.length);
      return { from: Math.min(start === -1 ? plain.length : start, plain.length), to: Math.min(end === -1 ? plain.length : end, plain.length) };
    }
    source += text.length;
  }
  return { from: 0, to: plain.length };
}

export interface Place {
  readonly span: Span;
  /** Its words were changed or are gone; this is the change made to them, or the paragraph they were in. */
  readonly moved: boolean;
}
/** Where a comment stands in the newest version. Null for one on the whole document, or on words whose paragraphs are gone. */
export function placeOf(review: Review, comment: Comment): Place | null {
  const { span } = comment;
  if (span === null) return null;
  const now = latest(review);
  const first = now.blocks.find((one) => one.id === span.block);
  const there = first !== undefined && now.blocks.some((one) => one.id === span.last);
  // The same words in the same place, over one paragraph or several.
  if (there && quoteFrom(now.blocks, span) === comment.quote) return { span, moved: false };
  for (const block of now.blocks) {
    const change = block.parts.find((part): part is Change => isChange(part) && part.on.includes(comment.id));
    if (change === undefined || !hasText(block)) continue;
    const range = rangeOf(block, change.id);
    return { span: { block: block.id, from: range.from, last: block.id, to: range.to }, moved: true };
  }
  if (first === undefined || !hasText(first)) return null;
  const found = find(first, comment.quote, span.from);
  return { span: found, moved: quoteFrom(now.blocks, found) !== comment.quote };
}
/** The same for words that were selected but not commented on yet: null when their paragraph is gone. */
export function refit(blocks: readonly Block[], span: Span, quote: string): Span | null {
  if (blocks.some((one) => one.id === span.block) && blocks.some((one) => one.id === span.last) && quoteFrom(blocks, span) === quote) return span;
  const first = blocks.find((one) => one.id === span.block);
  return first === undefined || !hasText(first) ? null : find(first, quote, span.from);
}

// --- Taking in the reviser's answer ----------------------------------------------------------------

/** The reviser's answer, by the numbers the document and its comments were given. */
export interface Answer {
  readonly answers: readonly { readonly comment: number; readonly outcome: "changed" | "unchanged" | "needs_info"; readonly note: string }[];
  readonly changes: readonly { readonly action: "replace" | "insert_after" | "remove"; readonly paragraph: number; readonly text: string; readonly comments: readonly number[] }[];
}
/** The paragraphs with text, as the reviser is shown them: paragraph 1 is the first. */
export const paragraphsOf = (version: Version): Block[] => version.blocks.filter(hasText);
/** The comments sent in this round, in the order they are numbered. */
export const sentOf = (review: Review): Comment[] => review.comments.filter((one) => one.state === "sent");

const EMPTY: Block = { id: "", parts: [], gap: "", next: null };
/** What is wrong with an answer, in words the reviser can act on. */
export function faultsOf(review: Review, answer: Answer): string[] {
  const shown = paragraphsOf(latest(review));
  const count = shown.length;
  const sent = sentOf(review);
  const out: string[] = [];
  const touched = new Set<number>();
  for (const { action, paragraph, text } of answer.changes) {
    if (!Number.isInteger(paragraph) || paragraph > count || paragraph < (action === "insert_after" ? 0 : 1)) out.push(`There is no paragraph ${paragraph}. They are numbered 1 to ${count}.`);
    if (action !== "insert_after") {
      if (touched.has(paragraph)) out.push(`Paragraph ${paragraph} is changed more than once. Give one change with its full new text.`);
      touched.add(paragraph);
    }
    if (action !== "remove" && text.trim() === "") out.push(`The change to paragraph ${paragraph} has no text.`);
  }
  const grown = answer.changes.reduce((sum, one) => sum + (one.action === "remove" ? 0 : one.text.length) - (one.action === "insert_after" ? 0 : textOf(shown[one.paragraph - 1] ?? EMPTY).length), documentOf(shown).length);
  if (grown > MOST.text && grown > documentOf(shown).length) out.push(`The document would be ${grown} characters long. It can hold ${MOST.text}.`);
  if (answer.changes.length === 0 && !sent.some((_, at) => answer.answers.some((one) => one.comment === at + 1))) out.push("Nothing was answered.");
  sent.forEach((_, at) => {
    if (!answer.answers.some((one) => one.comment === at + 1)) out.push(`Comment ${at + 1} has no answer.`);
  });
  return [...new Set(out)];
}

/** `block` as the next version starts from it: what the user dealt with is plain text now, and what they didn't is still a change. */
const carried = (review: Review, block: Block): Block => {
  const parts: Part[] = [];
  for (const part of block.parts) {
    const next = isChange(part) && isOpen(review, part) ? part : read(part);
    const last = parts.at(-1);
    if (typeof next === "string" && typeof last === "string") parts[parts.length - 1] = last + next;
    else parts.push(next);
  }
  return { ...block, parts };
};
/** The paragraphs the next version starts from. */
function startFrom(review: Review, open: boolean): Block[] {
  const before = latest(review).blocks;
  const blocks = before.map((block) => (open ? carried(review, block) : { ...block, parts: [textOf(block)] }));
  return blocks
    .map((block, at): Block => {
      const after = blocks[at + 1];
      if (after === undefined || !hasText(block) || !hasText(after)) return block;
      if (![...block.parts, ...after.parts].some(isChange)) return { ...block, gap: joint(before[at]!, before[at + 1]!), next: after.id };
      // Beside a change that can still be undone, what stood there before it is kept, unless words that are settled now need more.
      const same = baseOf(block) === baseOf(before[at]!) && baseOf(after) === baseOf(before[at + 1]!);
      return same || block.next !== after.id || holds(baseOf(block), block.gap, baseOf(after)) ? block : { ...block, gap: "\n\n" };
    })
    .filter((block) => hasText(block) || block.parts.some(isChange));
}
/** Paragraphs cut from new text, as blocks. */
const fresh = (cuts: readonly { text: string; gap: string }[], make: (text: string) => { id: string; change: Change }): Block[] => {
  const made = cuts.map((one) => ({ ...make(one.text), gap: one.gap }));
  return made.map(({ id, change, gap }, at) => ({ id, parts: [change], gap, next: made[at + 1]?.id ?? null }));
};

/** The next version from the reviser's answer. */
function revised(review: Review, answer: Answer, at: number): Review {
  const now = latest(review);
  const sent = sentOf(review);
  const shown = paragraphsOf(now);
  const n = now.n + 1;
  let count = 0;
  const change = (one: Fresh): Change => ({ id: `c${n}-${(count += 1)}`, ...one, yours: false, out: false, kept: false });
  const order = new Map(now.blocks.map((block, index) => [block.id, index]));
  const named = (numbers: readonly number[]) => numbers.map((one) => sent[one - 1]).filter((one) => one !== undefined);
  /** Its answer says something changed, or it got none. */
  const claims = (comment: Comment) => (answer.answers.find((one) => one.comment === sent.indexOf(comment) + 1)?.outcome ?? "changed") === "changed";

  /** Where in the source of `block` the comment's words are, when it is on it. */
  const reach = (comment: Comment, block: Block): { start: number; end: number } | undefined => {
    if (comment.span === null) return undefined;
    const index = order.get(block.id)!;
    const first = order.get(comment.span.block);
    const last = order.get(comment.span.last);
    if (first === undefined || last === undefined || index < first || index > last) return undefined;
    const { from, plain } = parse(textOf(block));
    const start = index === first ? from[Math.min(comment.span.from, plain.length)]! : 0;
    const end = index === last ? (from[Math.max(0, Math.min(comment.span.to, plain.length) - 1)] ?? 0) + 1 : textOf(block).length;
    return { start, end };
  };
  /** Which comments a change belongs to: `hit` are those whose words it is on. The rest of what the reviser names stays its claim. */
  const trace = ({ before, after }: Edited, hit: readonly Comment[], says: readonly Comment[]): Exclude<Traced, string> => {
    // One answered with "left as it was" or a question didn't cause it, unless the reviser says so. One on the whole document has no words to go by.
    const on = [...hit.filter((one) => says.includes(one) || claims(one)), ...says.filter((one) => isWhole(one) && claims(one))].map((one) => one.id);
    return { before, after, on: [...new Set(on)], says: [...new Set(says.map((one) => one.id))].filter((one) => !on.includes(one)) };
  };

  const blocks: Block[] = [];
  let made = 0;
  const insert = (cuts: readonly { text: string; gap: string }[], hit: readonly Comment[], says: readonly Comment[]) =>
    blocks.push(...fresh(cuts, (text) => ({ id: `n${n}-${(made += 1)}`, change: change({ ...trace({ before: "", after: text }, hit, says), mixed: false }) })));
  const added = (after: number) => {
    const beside = [shown[after - 1], shown[after]].filter((one) => one !== undefined);
    for (const one of answer.changes) {
      if (one.action !== "insert_after" || one.paragraph !== after) continue;
      const says = named(one.comments);
      insert(cut(lines(one.text)), says.filter((comment) => beside.some((block) => reach(comment, block) !== undefined)), says);
    }
  };

  added(0);
  for (const block of startFrom(review, true)) {
    const text = textOf(block);
    const number = shown.findIndex((one) => one.id === block.id) + 1;
    const made = number === 0 ? undefined : answer.changes.find((one) => one.action !== "insert_after" && one.paragraph === number);
    if (made === undefined) {
      blocks.push(block);
      if (number > 0) added(number);
      continue;
    }
    const says = named(made.comments);
    const on = sent.filter((comment) => reach(comment, block) !== undefined);
    if (made.action === "remove") {
      blocks.push({ ...block, parts: edited(block.parts, [trace({ before: text, after: "" }, on, says)], change) });
      added(number);
      continue;
    }
    const cuts = cut(lines(made.text));
    const first = asWas(text, cuts[0]!.text);
    // Only spaced differently, and for no comment: that is no change.
    const raws: Raw[] = says.length === 0 && spaced(first) === spaced(text) ? [text] : differences(text, first, says.length === 0 ? "old" : "lines");
    const { kind } = parse(text);
    let source = 0;
    const edits = raws.map((raw): Traced => {
      const start = source;
      source += (typeof raw === "string" ? raw : raw.before).length;
      if (typeof raw === "string") return raw;
      const lead = leadOf(raw.before).length;
      const hit = on.filter((comment) => {
        const range = reach(comment, block)!;
        const wide = raw.before === "" || (raws.length === 1 && (kind === "table" || kind === "code"));
        if (wide && !says.includes(comment)) return false;
        return raw.before === "" ? start >= range.start && start <= range.end + 1 : start + lead < range.end && source > range.start;
      });
      return trace(raw, hit, says);
    });
    blocks.push({ ...block, parts: edited(block.parts, edits, change) });
    insert(cuts.slice(1), on.filter((one) => says.includes(one)), says);
    added(number);
  }

  const comments = review.comments.map((comment): Comment => {
    const number = sent.indexOf(comment) + 1;
    if (number === 0) return comment;
    const found = answer.answers.find((one) => one.comment === number);
    if (found === undefined) return { ...comment, state: "answered", outcome: "missing" };
    return { ...comment, state: "answered", outcome: found.outcome, talk: [...comment.talk, { by: "reviser", text: oneLine(found.note).slice(0, 600) }] };
  });
  return { ...review, versions: trimmed([...review.versions, { n, at, blocks }], review.approved?.n), comments, waiting: null, trouble: null };
}
/** New text without the empty lines around it. The spaces that nest a list item stay. */
const lines = (text: string) => text.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
/** `text` with the mark `before` starts with, where an answer left it or its indent out: that would change the paragraph's kind unseen. */
function asWas(before: string, text: string): string {
  const was = parse(before);
  const now = parse(text);
  const marked = was.kind === "item" || was.kind === "heading" || was.kind === "quote";
  if (marked && now.kind === "text") return before.slice(0, was.prefix) + text.trimStart();
  const bare = text.trimStart();
  return was.kind === "item" && now.kind === "item" && bare === text && spaced(text) !== spaced(before) ? leadOf(before) + bare : text;
}
/** The newest versions, with the first and the approved one always kept. */
function trimmed(versions: readonly Version[], approved: number | undefined): readonly Version[] {
  const out = [...versions];
  while (out.length > MOST.versions) out.splice(out.findIndex((one) => one.n !== 1 && one.n !== approved), 1);
  return out;
}

// --- Every change a screen can make ----------------------------------------------------------------

export type Edit =
  | { readonly do: "comment"; readonly id: string; readonly version: number; readonly span: Span | null; readonly text: string }
  | { readonly do: "reword"; readonly id: string; readonly text: string }
  | { readonly do: "discard"; readonly id: string }
  | { readonly do: "accept"; readonly ids: readonly string[]; readonly on: boolean }
  | { readonly do: "reply"; readonly id: string; readonly text: string }
  | { readonly do: "undo"; readonly changes: readonly string[]; readonly on: boolean }
  | { readonly do: "keep"; readonly change: string; readonly on: boolean }
  | { readonly do: "rewrite"; readonly version: number; readonly block: string; /** The text it was changed from. */ readonly from: string; readonly text: string }
  | { readonly do: "approve"; readonly version: number; /** The document as the user saw it. */ readonly text: string }
  | { readonly do: "again" }
  | { readonly do: "stopped"; readonly round: string; readonly why: string | null };

const said = (text: string): string => {
  const out = text.trim();
  if (out === "") throw new Refused("Write a comment first.");
  if (out.length > MOST.comment) throw new Refused(`A comment can be ${MOST.comment.toLocaleString("en")} characters long.`);
  return out;
};
const commentIn = (review: Review, id: string): Comment => {
  const found = review.comments.find((one) => one.id === id);
  if (found === undefined) throw new Refused("That comment isn't there any more.");
  return found;
};
const withComment = (review: Review, id: string, next: Partial<Comment>): Review => ({ ...review, comments: review.comments.map((one) => (one.id === id ? { ...one, ...next } : one)) });
const withBlocks = (review: Review, blocks: readonly Block[]): Review => {
  const now = latest(review);
  const held = new Map(blocks.map((block) => [block.id, block]));
  // Comments on words that moved or changed find them again.
  const comments = review.comments.map((comment): Comment => {
    const { span } = comment;
    if (span === null || comment.version !== now.n || comment.state === "accepted") return comment;
    const before = now.blocks.find((one) => one.id === span.block);
    const after = held.get(span.block);
    if (before === undefined || after === undefined || span.block !== span.last || textOf(before) === textOf(after)) return comment;
    if (!hasText(after)) return comment;
    return { ...comment, span: find(after, parse(textOf(before)).plain.slice(span.from, span.to), span.from) };
  });
  return { ...review, comments, versions: [...review.versions.slice(0, -1), { ...now, blocks }] };
};
const withChanges = (review: Review, ids: readonly string[], next: Partial<Change>): Review => {
  const now = latest(review);
  const known = new Set(changesOf(now).map((one) => one.id));
  if (!ids.every((id) => known.has(id))) throw new Refused("That change isn't in this version any more.");
  return withBlocks(review, now.blocks.map((block) => (block.parts.some((part) => isChange(part) && ids.includes(part.id)) ? { ...block, parts: block.parts.map((part) => (isChange(part) && ids.includes(part.id) ? { ...part, ...next } : part)) } : block)));
};
const roomForDraft = (review: Review) => {
  if (review.comments.filter((one) => one.state === "draft").length >= MOST.comments) throw new Refused(`Send these ${MOST.comments} comments first.`);
};

function step(review: Review, edit: Edit, at: number): Review {
  if (edit.do === "stopped") {
    if (review.waiting?.round !== edit.round) return review;
    return { ...review, waiting: null, trouble: edit.why, comments: review.comments.map((one) => (one.state === "sent" ? { ...one, state: "draft" } : one)) };
  }
  if (review.waiting !== null) throw new Refused("Wait for the new version, or stop it first.");
  const now = latest(review);
  if (edit.do === "again") {
    if (!isLocked(review)) return review;
    const n = now.n + 1;
    // Comments not sent yet are on the same words in it.
    const comments = review.comments.map((one) => (one.state === "draft" && one.version === now.n ? { ...one, version: n } : one));
    return { ...review, comments, versions: trimmed([...review.versions, { n, at, blocks: startFrom(review, false) }], review.approved?.n) };
  }
  if (isLocked(review)) throw new Refused("This version is approved. Start another round to change it.");
  switch (edit.do) {
    case "comment": {
      if (review.comments.some((one) => one.id === edit.id)) return review;
      if (edit.version !== now.n) throw new Refused("There is a newer version. Comment on that one.");
      roomForDraft(review);
      const span = edit.span === null ? null : checked(now.blocks, edit.span);
      const comment: Comment = { id: edit.id, version: now.n, span, quote: span === null ? "" : quoteFrom(now.blocks, span), talk: [{ by: "you", text: said(edit.text) }], state: "draft", outcome: null };
      return { ...review, comments: [...review.comments, comment], trouble: null };
    }
    case "reword": {
      const comment = commentIn(review, edit.id);
      if (comment.state !== "draft") throw new Refused("That comment was already sent.");
      return withComment(review, edit.id, { talk: [...comment.talk.slice(0, -1), { by: "you", text: said(edit.text) }] });
    }
    case "discard": {
      const comment = commentIn(review, edit.id);
      if (comment.state !== "draft") throw new Refused("That comment was already sent.");
      // A reply taken back leaves the answer it was to.
      if (comment.talk.length > 1) return withComment(review, edit.id, { state: "answered", talk: comment.talk.slice(0, -1) });
      return { ...review, comments: review.comments.filter((one) => one.id !== edit.id) };
    }
    case "accept":
      return { ...review, comments: review.comments.map((one) => (edit.ids.includes(one.id) && one.state === (edit.on ? "answered" : "accepted") ? { ...one, state: edit.on ? "accepted" : "answered" } : one)) };
    case "reply": {
      const comment = commentIn(review, edit.id);
      if (comment.state !== "answered" && comment.state !== "accepted") throw new Refused("That comment has no answer yet.");
      roomForDraft(review);
      const span = placeOf(review, comment)?.span ?? null;
      // Words that were cut are kept as they were: the reviser has to know what the reply is about.
      return withComment(review, edit.id, { state: "draft", version: now.n, span, quote: (span === null ? "" : quoteFrom(now.blocks, span)) || comment.quote, talk: [...comment.talk, { by: "you", text: said(edit.text) }] });
    }
    case "undo":
      return withChanges(review, edit.changes, { out: edit.on });
    case "keep":
      return withChanges(review, [edit.change], { kept: edit.on });
    case "rewrite": {
      if (edit.version !== now.n) throw new Refused("There is a newer version. Edit that one.");
      const index = now.blocks.findIndex((one) => one.id === edit.block);
      if (index === -1) throw new Refused("That paragraph isn't there any more.");
      const block = now.blocks[index]!;
      const text = edit.text.replace(/\r\n?/g, "\n").trimEnd();
      const was = textOf(block);
      if (edit.from !== was) throw new Refused("This paragraph changed while you were editing it. Look at it as it is now, then edit it again.");
      if (text === was) return review;
      if (text.length > was.length && documentOf(now.blocks).length + text.length - was.length > MOST.text) throw new Refused("That would make the document too long.");
      const cuts = text.trim() === "" ? [{ text: "", gap: "" }] : cut(text);
      let next = Math.max(0, ...[...changesOf(now), ...now.blocks].map((one) => Number(/^y\d+-(\d+)$/.exec(one.id)?.[1] ?? 0)));
      const mine = (one: Fresh): Change => ({ id: `y${now.n}-${(next += 1)}`, ...one, yours: true, out: false, kept: false });
      const edits = differences(was, cuts[0]!.text, "new").map((raw): Traced => (typeof raw === "string" ? raw : { ...raw, on: [], says: [] }));
      const rest = fresh(cuts.slice(1), (added) => {
        const change = mine({ before: "", after: added, on: [], says: [], mixed: false });
        return { id: change.id, change };
      });
      return withBlocks(review, [...now.blocks.slice(0, index), { ...block, parts: edited(block.parts, edits, mine) }, ...rest, ...now.blocks.slice(index + 1)]);
    }
    case "approve":
      if (edit.version !== now.n) throw new Refused("There is a newer version. Look at that one first.");
      if (edit.text !== documentOf(now.blocks)) throw new Refused("This changed in another window. Look at it again, then approve it.");
      return { ...review, approved: { n: now.n, at } };
  }
}
/** Make `edits` in order, all or none. */
export function apply(review: Review, edits: readonly Edit[], at: number): Review {
  const next = edits.reduce((now, edit) => step(now, edit, at), review);
  return next === review ? review : { ...next, at, rev: review.rev + 1 };
}

/** Send the comments: nothing else can change until the answer lands or the round is stopped. */
export function sending(review: Review, waiting: Waiting): Review {
  if (review.waiting !== null) throw new Refused("A new version is already being written.");
  if (isLocked(review)) throw new Refused("This version is approved. Start another round to change it.");
  if (!review.comments.some((one) => one.state === "draft")) throw new Refused("There are no comments to send.");
  return { ...review, waiting, trouble: null, comments: review.comments.map((one) => (one.state === "draft" ? { ...one, state: "sent" } : one)), at: waiting.since, rev: review.rev + 1 };
}
/** Take in the answer of round `round`. An answer nobody waits for any more changes nothing. */
export function landed(review: Review, round: string, answer: Answer, at: number): Review {
  if (review.waiting?.round !== round) return review;
  return { ...revised(review, answer, at), at, rev: review.rev + 1 };
}

/** One review in the list: what it is, and what it wants. */
export interface Line {
  readonly id: string;
  readonly title: string;
  readonly by: string;
  readonly source: Source | null;
  readonly version: number;
  readonly approved: number | null;
  readonly waiting: boolean;
  readonly trouble: boolean;
  readonly drafts: number;
  readonly answers: number;
  readonly unasked: number;
  readonly at: number;
  readonly rev: number;
}
export const lineOf = (review: Review): Line => ({
  id: review.id, title: review.title, by: review.by, source: review.source, version: latest(review).n, approved: review.approved?.n ?? null,
  waiting: review.waiting !== null, trouble: review.trouble !== null, ...openOf(review), at: review.at, rev: review.rev,
});
/** What a review has to look at. */
export const looksOf = (line: Line): number => (line.waiting ? 0 : line.answers + line.unasked);
/** Something came back that the user hasn't dealt with. */
export const wantsYou = (line: Line): boolean => line.approved !== line.version && (line.trouble || looksOf(line) > 0);

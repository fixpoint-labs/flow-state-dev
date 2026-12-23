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
  /** The user's own edit. */
  readonly yours: boolean;
  /** Undone: the text before stands. */
  readonly out: boolean;
  /** One nobody asked for, which the user looked at and keeps. */
  readonly kept: boolean;
}
export type Part = string | Change;
export interface Block {
  readonly id: string;
  readonly parts: readonly Part[];
  /** The line breaks after it. */
  readonly gap: string;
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

export const MOST = { text: 60_000, comment: 2_000, title: 120, comments: 60, versions: 20, reviews: 300, brief: 4_000 } as const;

export const isChange = (part: Part): part is Change => typeof part !== "string";
const read = (part: Part): string => (isChange(part) ? (part.out ? part.before : part.after) : part);
/** A paragraph's source as it stands. */
export const textOf = (block: Block): string => block.parts.map(read).join("");
/** A paragraph's source before this version's changes. */
const baseOf = (block: Block): string => block.parts.map((part) => (isChange(part) ? part.before : part)).join("");
/** The whole document, as Markdown. */
export function documentOf(blocks: readonly Block[]): string {
  const there = blocks.filter((block) => textOf(block).trim() !== "");
  return there.map((block, at) => textOf(block) + (at === there.length - 1 ? "" : block.gap || "\n\n")).join("").trim();
}
export const latest = (review: Review): Version => review.versions.at(-1)!;
export const versionOf = (review: Review, n: number): Version | undefined => review.versions.find((one) => one.n === n);
export const changesOf = (version: Version): Change[] => version.blocks.flatMap((block) => block.parts.filter(isChange));
/** Nobody asked for it: it is on no comment's words, and the reviser named no comment for it. */
export const isUnasked = (change: Change): boolean => !change.yours && change.on.length === 0 && change.says.length === 0;
export const isLocked = (review: Review): boolean => review.approved?.n === latest(review).n;
/** The last thing the user wrote in a comment. */
export const wordsOf = (comment: Comment): string => comment.talk.filter((one) => one.by === "you").at(-1)?.text ?? "";

/** What still wants the user: answers not accepted, changes nobody asked for, and comments not sent. */
export function openOf(review: Review) {
  return {
    drafts: review.comments.filter((one) => one.state === "draft").length,
    answers: review.comments.filter((one) => one.state === "answered").length,
    unasked: changesOf(latest(review)).filter((one) => isUnasked(one) && !one.kept && !one.out).length,
  };
}

/** A title from the text: its first heading, or its first words. */
export function titleOf(text: string): string {
  const blocks = cut(text).map((one) => parse(one.text));
  const first = blocks.find((one) => one.kind === "heading") ?? blocks.find((one) => one.plain.trim() !== "");
  const plain = (first?.plain ?? "").replace(/\s+/g, " ").trim();
  if (plain.length <= 60) return plain || "Untitled";
  return `${plain.slice(0, 60).replace(/\s+\S*$/, "")}…`;
}
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

export function begin(input: { id: string; title?: string; text: string; by?: string; brief?: string; source?: Source }, at: number): Review {
  const text = input.text.replace(/\r\n?/g, "\n").trim();
  if (text === "") throw new Refused("There is no text to review.");
  if (text.length > MOST.text) throw new Refused(`This is ${text.length.toLocaleString("en")} characters long. The most a review can hold is ${MOST.text.toLocaleString("en")}.`);
  const blocks = cut(text).map((one, index) => ({ id: `p${index + 1}`, parts: [one.text], gap: one.gap }));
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

type Raw = string | { readonly before: string; readonly after: string };
/** What turns `before` into `after`: by sentence in prose, and whole for a table or code, which half a change would break. */
export function differences(before: string, after: string): Raw[] {
  if (before === after) return [before];
  if (before.trim() === "" || after.trim() === "") return [{ before, after }];
  const was = parse(before);
  const now = parse(after);
  if (was.kind !== now.kind || was.kind === "table" || was.kind === "code" || was.kind === "rule") return [{ before, after }];
  const mark = before.slice(0, was.prefix);
  if (mark !== after.slice(0, now.prefix)) return [{ before, after }];
  const a = sentences(before.slice(was.prefix));
  const b = sentences(after.slice(now.prefix));
  const same = (i: number, j: number) => a[i]!.trim() === b[j]!.trim();
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) table[i]![j] = same(i, j) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out: Raw[] = mark === "" ? [] : [mark];
  let gone: string[] = [];
  let fresh: string[] = [];
  const flush = () => {
    if (gone.length === fresh.length) gone.forEach((one, at) => out.push({ before: one, after: fresh[at]! }));
    else if (gone.length + fresh.length > 0) out.push({ before: gone.join(""), after: fresh.join("") });
    gone = [];
    fresh = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(i, j)) {
      flush();
      out.push(b[j]!);
      i += 1;
      j += 1;
    } else if (j >= b.length || (i < a.length && table[i + 1]![j]! >= table[i]![j + 1]!)) gone.push(a[i++]!);
    else fresh.push(b[j++]!);
  }
  flush();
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
/** Where `quote` is in a paragraph, nearest to `near`, or the whole paragraph when it is gone. */
function find(block: Block, quote: string, near: number): Span {
  const { plain } = parse(textOf(block));
  let best = -1;
  for (let at = plain.indexOf(quote); quote !== "" && at !== -1; at = plain.indexOf(quote, at + 1)) if (best === -1 || Math.abs(at - near) < Math.abs(best - near)) best = at;
  return best === -1 ? { block: block.id, from: 0, last: block.id, to: plain.length } : { block: block.id, from: best, last: block.id, to: best + quote.length };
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
/** Where a comment stands in the newest version. Null for one on the whole document, or on paragraphs no longer there. */
export function placeOf(review: Review, comment: Comment): Place | null {
  const { span } = comment;
  if (span === null) return null;
  const now = latest(review);
  if (comment.version === now.n) return now.blocks.some((one) => one.id === span.block) ? { span, moved: false } : null;
  for (const block of now.blocks) {
    const change = block.parts.find((part): part is Change => isChange(part) && part.on.includes(comment.id));
    if (change === undefined) continue;
    const range = rangeOf(block, change.id);
    return { span: { block: block.id, from: range.from, last: block.id, to: range.to }, moved: true };
  }
  const block = now.blocks.find((one) => one.id === span.block);
  if (block === undefined) return null;
  if (span.block === span.last && parse(textOf(block)).plain.slice(span.from, span.to) === comment.quote) return { span, moved: false };
  const found = find(block, comment.quote, span.from);
  return { span: found, moved: quoteOf(now.blocks, found) !== comment.quote };
}

// --- Taking in the reviser's answer ----------------------------------------------------------------

/** The reviser's answer, by the numbers the document and its comments were given. */
export interface Answer {
  readonly answers: readonly { readonly comment: number; readonly outcome: "changed" | "unchanged" | "needs_info"; readonly note: string }[];
  readonly changes: readonly { readonly action: "replace" | "insert_after" | "remove"; readonly paragraph: number; readonly text: string; readonly comments: readonly number[] }[];
}
/** The paragraphs with text, as the reviser is shown them: paragraph 1 is the first. */
export const paragraphsOf = (version: Version): Block[] => version.blocks.filter((block) => textOf(block).trim() !== "");
/** The comments sent in this round, in the order they are numbered. */
export const sentOf = (review: Review): Comment[] => review.comments.filter((one) => one.state === "sent");

/** What is wrong with an answer, in words the reviser can act on. */
export function faultsOf(review: Review, answer: Answer): string[] {
  const count = paragraphsOf(latest(review)).length;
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
  sent.forEach((_, at) => {
    if (!answer.answers.some((one) => one.comment === at + 1)) out.push(`Comment ${at + 1} has no answer.`);
  });
  return [...new Set(out)];
}

/** The next version from the reviser's answer. */
function revised(review: Review, answer: Answer, at: number): Review {
  const now = latest(review);
  const sent = sentOf(review);
  const shown = paragraphsOf(now);
  const n = now.n + 1;
  let next = 0;
  const newId = () => `c${n}-${(next += 1)}`;
  const order = new Map(now.blocks.map((block, index) => [block.id, index]));
  const named = (numbers: readonly number[]) => numbers.map((one) => sent[one - 1]).filter((one) => one !== undefined);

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
  /** Its answer says something changed, or it got none. */
  const claims = (comment: Comment) => (answer.answers.find((one) => one.comment === sent.indexOf(comment) + 1)?.outcome ?? "changed") === "changed";
  const change = (before: string, after: string, on: readonly Comment[], says: readonly Comment[]): Change => {
    // A comment on the whole document covers what the reviser says was for it, wherever it is.
    const own = [...new Set([...on, ...says.filter((one) => one.span === null)].map((one) => one.id))];
    return { id: newId(), before, after, on: own, says: [...new Set(says.map((one) => one.id))].filter((one) => !own.includes(one)), yours: false, out: false, kept: false };
  };

  const blocks: Block[] = [];
  let made = 0;
  /** New paragraphs, after `after`. On the words of a comment that is on that paragraph and named for them. */
  const insert = (text: string, gapFrom: Block | undefined, on: readonly Comment[], says: readonly Comment[]) => {
    const cuts = cut(text.replace(/\r\n?/g, "\n").trim());
    cuts.forEach((one, index) => {
      const tight = gapFrom !== undefined && parse(textOf(gapFrom)).kind === "item" && parse(one.text).kind === "item";
      blocks.push({ id: `n${n}-${(made += 1)}`, parts: [change("", one.text, on, says)], gap: index < cuts.length - 1 ? one.gap : tight ? "\n" : "\n\n" });
    });
  };
  const added = (after: number) => {
    const beside = [shown[after - 1], shown[after]].filter((one) => one !== undefined);
    for (const one of answer.changes) {
      if (one.action !== "insert_after" || one.paragraph !== after) continue;
      const says = named(one.comments);
      insert(one.text, shown[after - 1], says.filter((comment) => beside.some((block) => reach(comment, block) !== undefined)), says);
    }
  };

  added(0);
  for (const block of now.blocks) {
    const text = textOf(block);
    const number = shown.indexOf(block) + 1;
    if (number === 0) continue;
    const made = answer.changes.find((one) => one.action !== "insert_after" && one.paragraph === number);
    if (made === undefined) {
      blocks.push({ ...block, parts: [text] });
      added(number);
      continue;
    }
    const says = named(made.comments);
    const on = sent.filter((comment) => reach(comment, block) !== undefined);
    if (made.action === "remove") {
      blocks.push({ ...block, parts: [change(text, "", on, says)] });
      added(number);
      continue;
    }
    const cuts = cut(made.text.replace(/\r\n?/g, "\n").trim());
    // The mark of a list item, heading or quote is easily left out of an answer. Without it the paragraph would change its kind unasked.
    const was = parse(text);
    const whole = cuts[0]!.text;
    const fixed = (was.kind === "item" || was.kind === "heading" || was.kind === "quote") && parse(whole).kind === "text" ? text.slice(0, was.prefix) + whole : whole;
    let source = 0;
    const parts = differences(text, fixed).map((raw): Part => {
      if (typeof raw === "string") {
        source += raw.length;
        return raw;
      }
      const start = source;
      source += raw.before.length;
      const lead = raw.before.length - raw.before.trimStart().length;
      const hit = on.filter((comment) => {
        // It was answered with "left as it was" or a question: this change isn't its doing.
        if (!says.includes(comment) && !claims(comment)) return false;
        const range = reach(comment, block)!;
        return raw.before === "" ? says.includes(comment) && start >= range.start && start <= range.end + 1 : start + lead < range.end && source > range.start;
      });
      return change(raw.before, raw.after, hit, says);
    });
    blocks.push({ ...block, parts, gap: cuts.length > 1 ? cuts[0]!.gap : block.gap });
    if (cuts.length > 1) {
      insert(cuts.slice(1).map((one) => one.text + one.gap).join(""), block, on.filter((one) => says.includes(one)), says);
      blocks[blocks.length - 1] = { ...blocks.at(-1)!, gap: block.gap || "\n\n" };
    }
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
  | { readonly do: "undo"; readonly change: string; readonly on: boolean }
  | { readonly do: "keep"; readonly change: string; readonly on: boolean }
  | { readonly do: "rewrite"; readonly version: number; readonly block: string; readonly text: string }
  | { readonly do: "approve"; readonly version: number }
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
    return { ...comment, span: find(after, parse(textOf(before)).plain.slice(span.from, span.to), span.from) };
  });
  return { ...review, comments, versions: [...review.versions.slice(0, -1), { ...now, blocks }] };
};
const withChange = (review: Review, id: string, next: Partial<Change>): Review => {
  const now = latest(review);
  if (!changesOf(now).some((one) => one.id === id)) throw new Refused("That change isn't in this version any more.");
  return withBlocks(review, now.blocks.map((block) => (block.parts.some((part) => isChange(part) && part.id === id) ? { ...block, parts: block.parts.map((part) => (isChange(part) && part.id === id ? { ...part, ...next } : part)) } : block)));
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
    return { ...review, versions: trimmed([...review.versions, { n, at, blocks: paragraphsOf(now).map((block) => ({ ...block, parts: [textOf(block)] })) }], review.approved?.n) };
  }
  if (isLocked(review)) throw new Refused("This version is approved. Start another round to change it.");
  switch (edit.do) {
    case "comment": {
      if (review.comments.some((one) => one.id === edit.id)) return review;
      if (edit.version !== now.n) throw new Refused("There is a newer version. Comment on that one.");
      if (review.comments.filter((one) => one.state === "draft").length >= MOST.comments) throw new Refused(`Send these ${MOST.comments} comments first.`);
      const span = edit.span === null ? null : checked(now.blocks, edit.span);
      const comment: Comment = { id: edit.id, version: now.n, span, quote: span === null ? "" : quoteOf(now.blocks, span).slice(0, 1_000), talk: [{ by: "you", text: said(edit.text) }], state: "draft", outcome: null };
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
      const span = placeOf(review, comment)?.span ?? null;
      const empty = span !== null && span.block === span.last && span.to <= span.from;
      const whole = empty ? find(now.blocks.find((one) => one.id === span.block)!, "", 0) : span;
      return withComment(review, edit.id, { state: "draft", version: now.n, span: whole, quote: whole === null ? comment.quote : quoteOf(now.blocks, whole).slice(0, 1_000), talk: [...comment.talk, { by: "you", text: said(edit.text) }] });
    }
    case "undo":
      return withChange(review, edit.change, { out: edit.on });
    case "keep":
      return withChange(review, edit.change, { kept: edit.on });
    case "rewrite": {
      if (edit.version !== now.n) throw new Refused("There is a newer version. Edit that one.");
      const index = now.blocks.findIndex((one) => one.id === edit.block);
      if (index === -1) throw new Refused("That paragraph isn't there any more.");
      const block = now.blocks[index]!;
      const text = edit.text.replace(/\r\n?/g, "\n").trimEnd();
      if (text === textOf(block)) return review;
      if (documentOf(now.blocks).length + text.length - textOf(block).length > MOST.text) throw new Refused("That would make the document too long.");
      const cuts = text.trim() === "" ? [{ text: "", gap: block.gap }] : cut(text);
      const old = block.parts.filter(isChange);
      let next = Math.max(0, ...changesOf(now).filter((one) => one.id.startsWith("y")).map((one) => Number(one.id.split("-")[1])));
      const mine = (before: string, after: string): Change => old.find((one) => one.before === before && one.after === after) ?? { id: `y${now.n}-${(next += 1)}`, before, after, on: [], says: [], yours: true, out: false, kept: false };
      const first: Block = { ...block, gap: cuts.length > 1 ? cuts[0]!.gap : block.gap, parts: differences(baseOf(block), cuts[0]!.text).map((raw) => (typeof raw === "string" ? raw : mine(raw.before, raw.after))) };
      const rest = cuts.slice(1).map((one, at): Block => {
        const change = mine("", one.text);
        return { id: change.id, parts: [change], gap: at === cuts.length - 2 ? block.gap || "\n\n" : one.gap };
      });
      return withBlocks(review, [...now.blocks.slice(0, index), first, ...rest, ...now.blocks.slice(index + 1)]);
    }
    case "approve":
      if (edit.version !== now.n) throw new Refused("There is a newer version. Look at that one first.");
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

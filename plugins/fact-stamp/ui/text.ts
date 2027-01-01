/**
 * Words in a text: how a phrase is found in Markdown whatever its marks, how a few words of it are
 * put right, and how a passage is proved to stand in a source. Pure, and shared by the screens and
 * the server. It lives in `ui/` because a screen can't import from `kit/`.
 */

/** Where something was read or said. */
export interface Source {
  /** A file the teammate read, a page it opened, your own words in the conversation, or text you added here. */
  readonly how: "file" | "web" | "you" | "added";
  readonly title: string;
  /** A page's address, or a project file's path. Empty for the others. */
  readonly at: string;
}
export interface Material extends Source {
  readonly text: string;
}
export const LONGEST = { claim: 240, passage: 400, why: 240, name: 500, address: 8_000 } as const;
const SHORTEST = 15;

/** Why something was refused, in words for the user. */
export class Refused extends Error {}

/** `text` on one line. */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();
/** `text` on one line, cut at a word when it is longer than `most`. For words that explain, never for words that are quoted. */
export const clip = (text: string, most: number): string => {
  const line = oneLine(text);
  return line.length <= most ? line : `${line.slice(0, most - 1).replace(/\s+\S*$/, "")}…`;
};

/** Code, images, footnotes, links, escapes, runs of emphasis marks, and the gap between paragraphs. Every length has a limit, so no page can make this slow. */
const MARKS =
  /(?<code>`+)(?!`)[^\n]{0,400}?[^`\n]\k<code>(?!`)|!\[[^\]\n]{0,400}\]\([^)]{0,2000}\)|\[\\\[[^\]]{0,80}\\\]\]\([^)]{0,2000}\)|\[\d{1,3}\](?!\()|\[(?<link>(?:\\.|[^[\]\\]){0,400})\]\((?:[^()\s]|\([^()\s]{0,200}\)){0,2000}(?:\s+"[^"]{0,400}")?\)|(?<escape>\\)(?=[^\sA-Za-z0-9]|\n)|(?<run>\*+|_+)|(?<gap>\n[ \t]*\n)/gu;
/** Headings, quotes and invisible characters. */
const ALONE = /^[ \t]*(?:#{1,6}|>)[ \t]+|[\u200b\ufeff]/gm;
interface Span {
  readonly start: number;
  readonly end: number;
}
/** Where `text` holds Markdown and not words, and each pair of marks with what stands between them. */
function markup(text: string): { gone: Uint8Array; pairs: { outer: Span; inner: Span }[] } {
  const gone = new Uint8Array(text.length);
  const pairs: { outer: Span; inner: Span }[] = [];
  const pair = (outer: Span, inner: Span) => {
    gone.fill(1, outer.start, inner.start);
    gone.fill(1, inner.end, outer.end);
    pairs.push({ outer, inner });
  };
  const scan = (part: string, from: number) => {
    const marks = new RegExp(MARKS);
    /** Emphasis that has opened and not closed yet, the innermost last. */
    let open: Record<string, { readonly start: number; end: number }[]> = { "*": [], _: [] };
    for (let hit = marks.exec(part); hit !== null; hit = marks.exec(part)) {
      const start = from + hit.index;
      const end = start + hit[0].length;
      const { code, link, escape, run, gap } = hit.groups!;
      if (gap !== undefined) open = { "*": [], _: [] };
      else if (escape !== undefined) {
        gone[start] = 1;
        marks.lastIndex = hit.index + 2; // What it escapes is a plain character.
      } else if (run !== undefined) {
        const [before, after] = [text[start - 1], text[end]];
        // An underscore inside a word is part of the word: max_retries.
        const opens = after !== undefined && /\S/.test(after) && !(run[0] === "_" && wordy(before));
        const closes = before !== undefined && /\S/.test(before) && !(run[0] === "_" && wordy(after));
        const waiting = open[run[0]!]!;
        let at = start;
        while (closes && at < end && waiting.length > 0) {
          const opener = waiting.at(-1)!;
          const wide = Math.min(2, end - at, opener.end - opener.start);
          pair({ start: opener.end - wide, end: at + wide }, { start: opener.end, end: at });
          at += wide;
          opener.end -= wide;
          if (opener.end === opener.start) waiting.pop();
        }
        if (opens && at < end) waiting.push({ start: at, end });
      } else if (code !== undefined) pair({ start, end }, { start: start + code.length, end: end - code.length });
      else if (link !== undefined) {
        const inner = { start: start + 1, end: start + 1 + link.length };
        pair({ start, end }, inner);
        scan(link, inner.start);
      } else gone.fill(1, start, end);
    }
  };
  scan(text, 0);
  for (const hit of text.matchAll(ALONE)) gone.fill(1, hit.index, hit.index + hit[0].length);
  for (const row of text.matchAll(/^[ \t]*\|.*$/gm)) for (let i = 0; i < row[0].length; i += 1) if (row[0][i] === "|") gone[row.index + i] = 1;
  return { gone, pairs };
}
const SAME: Readonly<Record<string, string>> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "‑": "-", "−": "-" };

/** `text` as a reader sees it, without its Markdown, and where each character stood. */
export function readable(text: string): { readonly words: string; readonly at: readonly number[] } {
  const { gone } = markup(text);
  let words = "";
  let last = " "; // Looking at the end of `words` instead takes seconds on a long page.
  const at: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (gone[i] === 1) continue;
    const char = /\s/.test(text[i]!) ? " " : text[i]!;
    if (char === " " && last === " ") continue;
    words += last = char;
    at.push(i);
  }
  return { words, at };
}
/** Letter for letter the same length, so a place in it is a place in the original. */
const plain = (words: string): string => Array.from({ length: words.length }, (_, i) => SAME[words[i]!] ?? (words[i]!.toLowerCase().length === 1 ? words[i]!.toLowerCase() : words[i]!)).join("");
const bare = (words: string): string => plain(words).trim().replace(/^["']+|["']+$/g, "").trim();
const wordy = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Whether a needle from `i` to `last` would cut a word or a number of `hay` in two: "12" in "112", "500" in "1,500", "5" in ".5", "40" in "-40", "20" in "10-20". */
function cuts(hay: string, i: number, last: number): boolean {
  const before = hay.slice(Math.max(0, i - 2), i);
  const after = hay.slice(last, last + 2);
  if ((wordy(hay[i]) && wordy(before.at(-1))) || (wordy(hay[last - 1]) && wordy(after[0]))) return true;
  return (/\d/.test(hay[i]!) && /[.,]$|^-$|[^\p{L}\p{N}]-$|\d-$/u.test(before)) || (/\d/.test(hay[last - 1]!) && /^[.,-]\d/.test(after));
}

export type Hit = Span & { readonly words: string; readonly around: string };
/** A search in `text`, read once for any number of phrases. */
export function finder(text: string) {
  const { words, at } = readable(text);
  const hay = plain(words);
  /** Where `phrase` stands, whole words and numbers only, whatever the Markdown, the quote marks and the case. The first place `free` allows. */
  return (phrase: string, free: (start: number, end: number) => boolean = () => true): Hit | undefined => {
    // A phrase copied from the middle of some Markdown can hold half a pair of marks: then all marks go.
    for (const needle of new Set([bare(readable(phrase).words), bare(oneLine(phrase.replace(/[*_`\\[\]|]/g, "")))])) {
      if (needle === "") continue;
      for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
        const last = i + needle.length;
        if (cuts(hay, i, last)) continue;
        const start = at[i]!;
        const end = at[last - 1]! + 1;
        if (free(start, end)) return { start, end, words: words.slice(i, last), around: words.slice(Math.max(0, i - 400), last + 400) };
      }
    }
    return undefined;
  };
}
export const find = (text: string, phrase: string, free?: (start: number, end: number) => boolean): Hit | undefined => finder(text)(phrase, free);
/** `span`, grown until every pair of marks is wholly in it or wholly out, so other words can take its place. */
export function whole(text: string, span: Span): Span {
  let { start, end } = span;
  const { gone, pairs } = markup(text);
  // The smallest first: growing over one can reach into the one around it.
  for (const { outer, inner } of pairs.sort((a, b) => a.outer.end - a.outer.start - (b.outer.end - b.outer.start))) {
    const apart = end <= outer.start || start >= outer.end;
    const within = start >= inner.start && end <= inner.end;
    if (apart || within) continue;
    start = Math.min(start, outer.start);
    end = Math.max(end, outer.end);
  }
  // The backslash in front of its first character goes with it.
  if (text[start - 1] === "\\" && gone[start - 1] === 1) start -= 1;
  return { start, end };
}

/** Words of a claim that are wrong, and the ones to put there. */
export interface Swap {
  readonly wrong: string;
  readonly right: string;
}
/** `says` with `swaps` made in it and all else as it was. Null when a swap doesn't fit, or when no word of the claim would be left: that is another claim, not a correction. */
export function corrected(says: string, swaps: readonly Swap[]): string | null {
  const made: (Span & { words: string })[] = [];
  for (const { wrong, right } of swaps) {
    const free = (start: number, end: number) => made.every((one) => end <= one.start || start >= one.end);
    const hit = find(says, wrong, free);
    if (hit === undefined) return null;
    const span = whole(says, hit);
    // The end of a sentence is the claim's own.
    const end = /[.!?]$/.exec(hit.words)?.[0] ?? "";
    const line = readable(oneLine(right)).words.trim().replace(/[.!?]+$/, "");
    const words = (/^\p{Lu}/u.test(hit.words) && span.start === 0 ? line.slice(0, 1).toUpperCase() + line.slice(1) : line) + end;
    if (line === "" || /[|[\]<>]/.test(words) || !free(span.start, span.end)) return null;
    made.push({ ...span, words });
  }
  made.sort((a, b) => a.start - b.start);
  const left = made.reduceRight((now, { start, end }) => now.slice(0, start) + now.slice(end), says);
  const fit = made.reduceRight((now, { start, end, words }) => now.slice(0, start) + words + now.slice(end), says);
  return !/[\p{L}\p{N}]/u.test(readable(left).words) || fit === says || fit.length > LONGEST.claim ? null : fit;
}
/** `after` as `before` with words struck out and put in. */
export function diff(before: string, after: string): { readonly words: string; readonly kind: "same" | "out" | "in" }[] {
  const [a, b] = [before.split(" "), after.split(" ")];
  // How many words the rest of both have in common, from each pair of places on.
  const common = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) for (let j = b.length - 1; j >= 0; j -= 1) common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
  const parts: { words: string; kind: "same" | "out" | "in" }[] = [];
  const put = (kind: "same" | "out" | "in", word: string) => {
    const last = parts.at(-1);
    if (last?.kind === kind) last.words += ` ${word}`;
    else parts.push({ words: word, kind });
  };
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) (put("same", a[i]!), (i += 1), (j += 1));
    else if (i < a.length && (j === b.length || common[i + 1]![j]! >= common[i]![j + 1]!)) (put("out", a[i]!), (i += 1));
    else (put("in", b[j]!), (j += 1));
  }
  return parts;
}

/** A web address as words. */
const addressWords = (at: string): string => {
  try {
    return decodeURIComponent(at.replace(/\+/g, " "));
  } catch {
    return at;
  }
};
/** Where a source is, in a few words. */
export const siteOf = ({ how, title, at }: Source): string => {
  if (how === "you") return "You, in the conversation";
  if (how === "file") return at;
  if (how === "added") return title;
  try {
    return new URL(at).hostname.replace(/^www\./, "");
  } catch {
    return title;
  }
};
/** The page's address, opening at the passage where the browser can. Undefined for anything but a page. */
export function linkTo(source: Source, passage: string): string | undefined {
  if (!/^https?:\/\//i.test(source.at)) return undefined;
  const words = passage.split(" ");
  const part = (from: number, to?: number) => encodeURIComponent(words.slice(from, to).join(" ")).replace(/-/g, "%2D");
  return `${source.at.split("#")[0]}#:~:text=${words.length > 10 ? `${part(0, 5)},${part(-5)}` : part(0)}`;
}

/** `passage` as it stands in `one`, with the text around it. Undefined when it isn't there word for word. */
export function prove(one: Material, passage: string): { passage: string; around: string } | undefined {
  const said = oneLine(passage);
  if (said.length < SHORTEST || said.length > LONGEST.passage) return undefined;
  // A page that was asked for these very words may only be repeating them.
  if (find(addressWords(one.at), said.replace(/[.!?]$/, "")) !== undefined) return undefined;
  const place = find(one.text, said);
  // A bullet in front belongs to the page, not to the sentence.
  return place === undefined ? undefined : { passage: place.words.replace(/^[-*+•]\s+/, ""), around: place.around };
}

/** A model's id as a name: "anthropic/claude-haiku-5-5" is "Claude Haiku 5.5". */
export const modelName = (id: string): string =>
  (id.split("/").at(-1) ?? id)
    .replace(/(\d)-(?=\d)/g, "$1.")
    .replace(/^gpt-/, "GPT_")
    .split("-")
    .map((word) => (word === "" ? "" : word[0]!.toUpperCase() + word.slice(1)))
    .join(" ")
    .replace("GPT_", "GPT-");

/**
 * Counting edits: what changed between a draft as written and as edited.
 *
 * One edit is one changed passage. Two changes with a single unchanged word between them are one
 * edit, and a passage never spans sentences: each sentence reworded, added or taken out is an edit
 * of its own, so rewriting a whole draft isn't "1 edit". Spaces and line breaks alone never count. Pure, and shared: the screen counts while you type, and the
 * server counts the same way when it stores a draft.
 */
export interface Edit {
  readonly before: string;
  readonly after: string;
  /** The space before it, when there is one. */
  readonly gap: string;
  /** Where it is, 0 to 1, reading what was taken out and what was put in in order. */
  readonly at: number;
  /** How many words it touched. */
  readonly size: number;
}
/** A stretch of the edited draft: unchanged words, or the edit numbered `edit` (from 0). */
export type Part = { readonly text: string } | { readonly edit: number };
export interface Marked {
  readonly edits: readonly Edit[];
  readonly parts: readonly Part[];
}

interface Token {
  readonly text: string;
  /** The spaces before it. */
  readonly gap: string;
}
/** Scripts written without spaces between words: each character is a token. */
const UNSPACED = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}\\p{Script=Lao}\\p{Script=Khmer}";
const LETTER = `(?:(?![${UNSPACED}])[\\p{L}\\p{N}]\\p{M}*)`;
const TOKEN = new RegExp(
  [
    "(\\n[ \\t]*(?:\\n\\s*)?)",
    `[${UNSPACED}]\\p{M}*`,
    `${LETTER}+(?:['’\\-.,:/@_]${LETTER}+)*`,
    "\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}]*(?:\\u200D\\p{Extended_Pictographic}[\\uFE0F\\p{Emoji_Modifier}]*)*",
    "[^\\s]",
  ].join("|"),
  "gu",
);
const isWord = (token: Token) => /[\p{L}\p{N}]/u.test(token.text);
const isBreak = (token: Token) => token.text.startsWith("\n");
const ends = (token: Token) => isBreak(token) || /^[.!?…。！？।]$/.test(token.text);

function tokens(text: string): Token[] {
  const out: Token[] = [];
  let last = 0;
  for (const found of text.trim().matchAll(TOKEN)) {
    // A break is a new line or a new paragraph; how many blank lines doesn't matter.
    const raw = found[1] === undefined ? found[0] : found[1].split("\n").length > 2 ? "\n\n" : "\n";
    out.push({ text: raw, gap: found[1] === undefined ? text.trim().slice(last, found.index).replace(/\n/g, "") : "" });
    last = found.index + found[0].length;
  }
  return out;
}
const joined = (list: readonly Token[]) => list.map((token, at) => (at === 0 ? token.text : token.gap + token.text)).join("");

/**
 * Which tokens of `a` and `b` stay, as the longest run of matches in order. A word outweighs a mark, and a
 * mark between two changes is no match: the full stop of one sentence isn't the full stop of the next.
 */
function kept(a: readonly Token[], b: readonly Token[]): [number, number][] {
  const same = (i: number, j: number) => a[i]!.text === b[j]!.text;
  let from = 0;
  while (from < a.length && from < b.length && same(from, from)) from += 1;
  let tail = 0;
  while (tail < a.length - from && tail < b.length - from && same(a.length - 1 - tail, b.length - 1 - tail)) tail += 1;
  const n = a.length - from - tail;
  const m = b.length - from - tail;
  const wide = m + 1;
  const table = new Uint16Array((n + 1) * wide);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * wide + j] = same(from + i, from + j) ? table[(i + 1) * wide + j + 1]! + (isWord(a[from + i]!) ? 2 : 1) : Math.max(table[(i + 1) * wide + j]!, table[i * wide + j + 1]!);
    }
  }
  const pairs: [number, number][] = Array.from({ length: from }, (_, at) => [at, at]);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (same(from + i, from + j)) pairs.push([from + i++, from + j++]);
    else if (table[(i + 1) * wide + j]! >= table[i * wide + j + 1]!) i += 1;
    else j += 1;
  }
  for (let at = tail; at > 0; at -= 1) pairs.push([a.length - at, b.length - at]);
  const beside = ([i, j]: [number, number], next?: [number, number]) => next !== undefined && Math.abs(next[0] - i) === 1 && Math.abs(next[1] - j) === 1;
  return pairs.filter((pair, at) => isWord(a[pair[0]]!) || isBreak(a[pair[0]]!) || beside(pair, pairs[at - 1]) || beside(pair, pairs[at + 1]) || pair[0] === a.length - 1 && pair[1] === b.length - 1);
}

interface Hunk {
  a: [number, number];
  b: [number, number];
}

/** The stretches that differ, with near neighbours joined. */
function hunks(a: readonly Token[], b: readonly Token[]): Hunk[] {
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...kept(a, b), [a.length, b.length] as const]) {
    if (x > i || y > j) {
      const last = out.at(-1);
      const between = last === undefined ? [] : a.slice(last.a[1], i);
      const near = last !== undefined && between.length <= 2 && between.filter(isWord).length <= 1 && !between.some(ends);
      if (near) {
        last.a[1] = x;
        last.b[1] = y;
      } else out.push({ a: [i, x], b: [j, y] });
    }
    i = x + 1;
    j = y + 1;
  }
  // A changed mark is shown with its word: "Thursday!" became "Thursday."
  for (const [at, hunk] of out.entries()) {
    const [x, y] = [hunk.a[0], hunk.b[0]];
    const first = (list: readonly Token[], span: [number, number]) => list.slice(...(pieces(list, span)[0] ?? [0, 0]));
    const bare = [...first(a, hunk.a), ...first(b, hunk.b)];
    const free = x > (out[at - 1]?.a[1] ?? 0) && y > (out[at - 1]?.b[1] ?? 0);
    if (free && bare.some((token) => !isBreak(token)) && !bare.some(isWord) && x < hunk.a[1] && y < hunk.b[1] && isWord(a[x - 1]!)) {
      hunk.a = [x - 1, hunk.a[1]];
      hunk.b = [y - 1, hunk.b[1]];
    }
  }
  // "One. Two." without "Two." can read as ". Two" taken out. Move it along to start with a sentence.
  for (const [at, hunk] of out.entries()) {
    const only = hunk.a[0] === hunk.a[1] ? { list: b, span: hunk.b } : hunk.b[0] === hunk.b[1] ? { list: a, span: hunk.a } : undefined;
    if (only === undefined) continue;
    const { list, span } = only;
    const room = (out[at + 1]?.a[0] ?? a.length) - hunk.a[1];
    const starts = (by: number) => span[0] + by === 0 || ends(list[span[0] + by - 1]!);
    let by = 0;
    while (!starts(by) && by < room && list[span[0] + by]!.text === list[span[1] + by]?.text) by += 1;
    if (!starts(by)) {
      const back = Math.min(hunk.a[0] - (out[at - 1]?.a[1] ?? 0), hunk.b[0] - (out[at - 1]?.b[1] ?? 0));
      by = 0;
      while (!starts(by) && -by < back && list[span[0] + by - 1]!.text === list[span[1] + by - 1]?.text) by -= 1;
    }
    if (by !== 0 && starts(by)) {
      hunk.a = [hunk.a[0] + by, hunk.a[1] + by];
      hunk.b = [hunk.b[0] + by, hunk.b[1] + by];
    }
  }
  return out;
}

/** `span` of `list`, cut into sentences. A break or a list number goes with the sentence after it. */
function pieces(list: readonly Token[], [from, to]: [number, number]): [number, number][] {
  const out: number[] = [];
  let words = 0;
  for (let at = from; at < to; at += 1) {
    if (isWord(list[at]!)) words += 1;
    const number = words === 1 && list[at]!.text === "." && /^\d+$/.test(list[at - 1]?.text ?? "") && (at - 2 < from || isBreak(list[at - 2]!));
    const closing = list.slice(from, at + 1).some((token) => /^[.!?…。！？।]$/.test(token.text));
    if (!ends(list[at]!) || number || (words === 0 && !(closing && at === from)) || (at + 1 < to && ends(list[at + 1]!))) continue;
    out.push(at + 1);
    words = 0;
  }
  if (to > from && out.at(-1) !== to) out.push(to);
  return out.map((end, at) => [out[at - 1] ?? from, end]);
}

/** How the edited draft `final` differs from the draft as written. */
export function compare(original: string, final: string): Marked {
  const a = tokens(original);
  const b = tokens(final);
  const edits: Edit[] = [];
  const parts: Part[] = [];
  const spots: number[] = [];
  /** How far into the marked-up draft we are, in tokens. */
  let read = 0;
  const add = (from: Hunk) => {
    const before = a.slice(...from.a);
    const after = b.slice(...from.b);
    if (joined(before) === joined(after) || [...before, ...after].every(isBreak)) return plain(from.b[1]);
    parts.push({ edit: edits.length });
    spots.push(read + (before.length + after.length) / 2);
    read += before.length + after.length;
    shown = from.b[1];
    edits.push({ before: joined(before), after: joined(after), gap: (before[0] ?? after[0])?.gap ?? "", at: 0, size: Math.max(1, before.filter(isWord).length, after.filter(isWord).length) });
  };
  let shown = 0;
  const plain = (to: number) => {
    if (to <= shown) return;
    parts.push({ text: b.slice(shown, to).map((token) => token.gap + token.text).join("") });
    read += to - shown;
    shown = to;
  };
  for (const hunk of hunks(a, b)) {
    plain(hunk.b[0]);
    const was = pieces(a, hunk.a);
    const now = pieces(b, hunk.b);
    // Sentence for sentence. The ones left over were taken out, or added: before the rest when the
    // passage runs on into a sentence that stayed, after it when it ends one.
    const runsOn = [hunk.a[1] - 1, hunk.b[1] - 1].some((end, side) => end >= (side === 0 ? hunk.a : hunk.b)[0] && !ends((side === 0 ? a : b)[end]!));
    const most = Math.max(was.length, now.length);
    const [offA, offB] = runsOn ? [most - was.length, most - now.length] : [0, 0];
    for (let at = 0; at < most; at += 1) add({ a: was[at - offA] ?? [0, 0], b: now[at - offB] ?? [shown, shown] });
  }
  plain(b.length);
  return { edits: edits.map((edit, at) => ({ ...edit, at: spots[at]! / Math.max(1, read) })), parts };
}

export const wordsOf = (text: string): number => tokens(text).filter(isWord).length;

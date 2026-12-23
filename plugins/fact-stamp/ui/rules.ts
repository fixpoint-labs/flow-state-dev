/**
 * The rules of a stamp: what a draft holds, how a phrase is found in a text, and what each edit does.
 *
 * Pure, and shared: the screens read with it, and the server (`kit/`) applies every edit through it.
 * It lives in `ui/` because a screen can't import from `kit/`.
 */
export type Kind = "checked" | "disputed" | "none";

export interface Source {
  /** The page's or file's own title. */
  readonly title: string;
  /** A page's address, or a project file's path. Empty for the source sent with the draft. */
  readonly at: string;
}
export interface Stamp {
  readonly kind: Kind;
  /** The model that decided it. */
  readonly by: string;
  readonly why: string;
  /** Where the passage stands. Null only for a claim with no source. */
  readonly source: Source | null;
  readonly passage: string;
  /** A claim with no source: the pages and files that were opened. */
  readonly looked: readonly string[];
  /** A disputed claim: words the passage does support, or null. */
  readonly wording: string | null;
}
export interface Claim {
  readonly id: string;
  /** The claim's words, exactly as they stand in the draft at `start`. */
  readonly says: string;
  readonly start: number;
  readonly stamp: Stamp | null;
  /** What it said, and its stamp, before the suggested wording was used. */
  readonly was: { readonly says: string; readonly stamp: Stamp } | null;
  /** The writer keeps a disputed or unsourced claim as it is, and may say what it rests on. It stays unconfirmed. */
  readonly kept: { readonly note: string } | null;
  /** The last passage that touched on the claim and didn't settle it: shown when it ends without a source. */
  readonly near: Pick<Stamp, "passage"> & { readonly source: Source } | null;
}
export interface Draft {
  readonly id: string;
  readonly text: string;
  /** The one source to check against, sent with the draft. Null: the web and the project. Screens get it without its text. */
  readonly against: { readonly name: string; readonly text: string } | null;
  /** Whose words these are, when a teammate's reply was sent. Null: pasted. */
  readonly writer: { readonly name: string; readonly model: string } | null;
  /** The reply it came from. */
  readonly reply: string | null;
  /** The model that decides the stamps, and whether the app had no other than the writer's. */
  readonly stamper: { readonly model: string; readonly same: boolean };
  /** The checker's conversation about this draft. */
  readonly conversation: string;
  readonly at: number;
  /** The checker has read it and outlined its claims. */
  readonly read: boolean;
  /** The lookup the last "no source" rested on, so that no other claim can use it too. */
  readonly spent: string | null;
  readonly claims: readonly Claim[];
  /** Why a stamp couldn't be decided, the last time that happened. */
  readonly trouble: string | null;
}
export interface Desk {
  readonly drafts: readonly Draft[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const MOST = { drafts: 8, claims: 20 } as const;
export const LONGEST = { text: 12_000, against: 40_000, claim: 240, passage: 400, why: 240 } as const;
const SHORTEST = { text: 20, claim: 8, passage: 15 } as const;
export const EMPTY: Desk = { drafts: [], version: 0 };

/** An edit the desk refuses, in words for whoever made it. */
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
/** The words of `text` that stand between two places in it, read with the whole text in view. */
export const between = ({ words, at }: ReturnType<typeof readable>, start: number, end: number): string => at.reduce((part, place, i) => (place >= start && place < end ? part + words[i] : part), "");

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

/** Where `phrase` stands in `text`, whole words and numbers only, whatever the Markdown, the quote marks and the case. The first place `free` allows. */
export function find(text: string, phrase: string, free: (start: number, end: number) => boolean = () => true): (Span & { words: string; around: string }) | undefined {
  const { words, at } = readable(text);
  const hay = plain(words);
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
}
/** `span`, grown until every pair of marks is wholly in it or wholly out, so other words can take its place. */
function whole(text: string, span: Span): Span {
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

export const endOf = (claim: Claim): number => claim.start + claim.says.length;
/** Whether the writer still has to do something about it. */
export const toReview = ({ stamp, kept }: Claim): boolean => stamp !== null && stamp.kind !== "checked" && kept === null;
/** Whether better words for it wait to be used. */
export const suggested = (claim: Claim): boolean => toReview(claim) && claim.stamp!.wording !== null;
/** How many claims stand where. A claim the writer keeps counts only as kept. */
export const tally = (draft: Draft) => {
  const count = (kind: Kind) => draft.claims.filter((claim) => claim.stamp?.kind === kind && claim.kept === null).length;
  return { checked: count("checked"), disputed: count("disputed"), none: count("none"), kept: draft.claims.filter((claim) => claim.kept !== null).length, review: draft.claims.filter(toReview).length, left: draft.claims.filter((claim) => claim.stamp === null).length };
};
/** What the stamps come to, the ones to act on first: "1 disputed, 2 checked". */
export function inShort(draft: Draft): string {
  const { checked, disputed, none, kept } = tally(draft);
  return [disputed && `${disputed} disputed`, none && `${none} without a source`, kept && `${kept} kept by you`, checked && `${checked} checked`].filter(Boolean).join(", ");
}
/** A draft's first line, for a list, and the next when that is only a short heading. */
export function nameOf(draft: Draft): string {
  const [first = "", second] = draft.text.split("\n").map((line) => readable(line).words.trim()).filter((line) => line !== "");
  return clip(first.length < 24 && second !== undefined ? `${first.replace(/[:,.]$/, "")}: ${second}` : first, 70);
}

/** What the screens may do. A screen can't stamp: only the checker's tools can. `says` is what the claim said on the screen: another window may have changed it. */
export type Edit =
  | { readonly do: "add"; readonly draft: Pick<Draft, "id" | "text" | "against" | "writer" | "reply" | "conversation" | "stamper" | "at"> }
  | { readonly do: "remove"; readonly id: string }
  /** Put `wording`, or else the suggested one, in the draft. The claim is then to be checked again. */
  | { readonly do: "reword"; readonly id: string; readonly claim: string; readonly says: string; readonly wording?: string }
  /** Put the suggested `wordings` that wait in the draft, in one go. One that came up since the user looked isn't among them. */
  | { readonly do: "rewordAll"; readonly id: string; readonly wordings: readonly string[] }
  /** Keep a claim that isn't confirmed, with a note, or with null take that back. */
  | { readonly do: "keep"; readonly id: string; readonly claim: string; readonly says: string; readonly note: string | null }
  | { readonly do: "restore"; readonly id: string; readonly claim: string; readonly says: string };
export type Work =
  | Edit
  | { readonly do: "outline"; readonly id: string; readonly claims: readonly string[] }
  /** `says` is what the claim said when it was judged. */
  | { readonly do: "stamp"; readonly id: string; readonly claim: string; readonly says: string; readonly stamp: Stamp; readonly lookup?: string }
  | { readonly do: "near"; readonly id: string; readonly claim: string; readonly says: string; readonly near: NonNullable<Claim["near"]> }
  | { readonly do: "trouble"; readonly id: string; readonly said: string };

export const draftOf = (desk: Desk, id: string): Draft => {
  const draft = desk.drafts.find((one) => one.id === id);
  if (draft === undefined) throw new Refused("That draft isn't here any more.");
  return draft;
};
export const claimOf = (draft: Draft, id: string): Claim => {
  const claim = draft.claims.find((one) => one.id === id);
  if (claim === undefined) throw new Refused(`There is no claim "${id}" in that draft.`);
  return claim;
};

/** Where one cell, item or paragraph ends and the next starts. New words for a claim that ran over one would take it out. */
const BREAKS = /\||\n[ \t]*(?:\n|(?:[-*+>]|#{1,6}|\d+[.)])[ \t])/;
/** `phrases` as claims of `text` beside the ones it has, all in the order they stand, and those that couldn't be. */
export function outline(text: string, phrases: readonly string[], had: readonly Claim[] = []): { claims: Claim[]; missed: string[] } {
  const found: Span[] = [];
  const missed: string[] = [];
  const room = MOST.claims - had.length;
  const taken = had.map((claim): Span => ({ start: claim.start, end: endOf(claim) }));
  for (const phrase of phrases) {
    if (found.length === room) break;
    const free = (start: number, end: number) => ((span) => [...taken, ...found].every((one) => span.end <= one.start || span.start >= one.end))(whole(text, { start, end }));
    const hit = find(text, phrase, free);
    const place = hit === undefined ? undefined : whole(text, hit);
    if (place === undefined || place.end - place.start < SHORTEST.claim || place.end - place.start > LONGEST.claim || BREAKS.test(text.slice(place.start, place.end))) missed.push(clip(phrase, 80));
    else found.push(place);
  }
  found.sort((a, b) => a.start - b.start);
  const added = found.map(({ start, end }, i): Claim => ({ id: `c${had.length + i + 1}`, says: text.slice(start, end), start, stamp: null, was: null, kept: null, near: null }));
  return { claims: [...had, ...added].sort((a, b) => a.start - b.start), missed };
}

/** `draft` with claim `id` saying `says`, and everything after it moved along. */
function reworded(draft: Draft, claim: Claim, says: string, stamp: Stamp | null, was: Claim["was"]): Draft {
  const moved = says.length - claim.says.length;
  return {
    ...draft,
    text: draft.text.slice(0, claim.start) + says + draft.text.slice(endOf(claim)),
    claims: draft.claims.map((one) => (one.id === claim.id ? { ...one, says, stamp, was, kept: null, near: null } : one.start > claim.start ? { ...one, start: one.start + moved } : one)),
  };
}

/** `draft` with other words for a stamped claim, which is then to be checked again. Its first words are kept. */
const replaced = (draft: Draft, claim: Claim, wording: string): Draft => reworded(draft, claim, wording, null, claim.was ?? { says: claim.says, stamp: claim.stamp! });

/** The draft on the desk that `sent` already is, if any. */
export const sentBefore = (desk: Desk, sent: Pick<Draft, "id" | "reply">): Draft | undefined => desk.drafts.find((one) => one.id === sent.id || (sent.reply !== null && one.reply === sent.reply));

function changed(desk: Desk, work: Work): readonly Draft[] {
  if (work.do === "add") {
    const { text } = work.draft;
    if (text.trim().length < SHORTEST.text) throw new Refused("That's too short to hold a claim. Send a sentence or more.");
    if (text.length > LONGEST.text) throw new Refused(`That's ${text.length.toLocaleString("en-US")} characters. Send at most ${LONGEST.text.toLocaleString("en-US")} at a time.`);
    const { against } = work.draft;
    if (against !== null && against.text.trim().length < SHORTEST.text) throw new Refused("The source is too short to check against. Paste more of it.");
    if (against !== null && against.text.length > LONGEST.against) throw new Refused(`The source is ${against.text.length.toLocaleString("en-US")} characters. Send at most ${LONGEST.against.toLocaleString("en-US")}: the part this draft is about.`);
    // Sent twice, by a second window or after an answer that got lost: the first one stands.
    if (sentBefore(desk, work.draft) !== undefined) return desk.drafts;
    return [{ ...work.draft, read: false, spent: null, claims: [], trouble: null }, ...desk.drafts].slice(0, MOST.drafts);
  }
  const draft = draftOf(desk, work.id);
  if (work.do === "remove") return desk.drafts.filter((one) => one !== draft);
  const next = ((): Draft => {
    if (work.do === "trouble") return { ...draft, trouble: clip(work.said, 200) };
    if (work.do === "outline") {
      const { claims, missed } = outline(draft.text, work.claims, draft.claims);
      if (draft.read && claims.length === draft.claims.length) throw new Refused("That adds no claim. Check the ones that are outlined.");
      if (claims.length === 0 && missed.length > 0) throw new Refused("None of those phrases stand in the draft. Copy each one exactly, word for word.");
      return { ...draft, read: true, claims };
    }
    if (work.do === "rewordAll") {
      const waiting = draft.claims.filter((claim) => suggested(claim) && work.wordings.includes(claim.stamp!.wording!));
      if (waiting.length === 0) throw new Refused("No suggested wording is waiting any more.");
      // Each one moves the claims after it, so each is read from the draft as it is by then.
      return waiting.reduce((now, { id }) => replaced(now, claimOf(now, id), claimOf(now, id).stamp!.wording!), draft);
    }
    const claim = claimOf(draft, work.claim);
    if (work.do === "stamp" || work.do === "near") {
      if (claim.stamp !== null) throw new Refused(`Claim ${claim.id} is already stamped.`);
      if (claim.says !== work.says) throw new Refused(`Claim ${claim.id} was reworded meanwhile. Read the draft again.`);
      if (work.do === "near") return { ...draft, claims: draft.claims.map((one) => (one === claim ? { ...one, near: work.near } : one)) };
      if (work.lookup !== undefined && work.lookup === draft.spent) throw new Refused(`That lookup was for another claim. Look for ${claim.id} too.`);
      return { ...draft, trouble: null, spent: work.lookup ?? draft.spent, claims: draft.claims.map((one) => (one === claim ? { ...one, stamp: work.stamp } : one)) };
    }
    if (claim.says !== work.says) throw new Refused("That claim was changed meanwhile. Look at it again.");
    if (work.do === "reword") {
      if (claim.stamp === null) throw new Refused("That claim is being checked. Change it once it has a stamp.");
      const wording = work.wording === undefined ? claim.stamp.wording : oneLine(work.wording);
      if (wording === null) throw new Refused("There is no other wording for that claim any more.");
      if (wording === oneLine(claim.says)) throw new Refused("Those are the words it has now.");
      if (wording.length < SHORTEST.claim || wording.length > LONGEST.claim) throw new Refused(`Use between ${SHORTEST.claim} and ${LONGEST.claim} characters.`);
      return replaced(draft, claim, wording);
    }
    if (work.do === "keep") {
      if (work.note !== null && !toReview(claim)) throw new Refused("That claim doesn't need keeping any more.");
      return { ...draft, claims: draft.claims.map((one) => (one === claim ? { ...one, kept: work.note === null ? null : { note: clip(work.note, LONGEST.why) } } : one)) };
    }
    if (claim.was === null) throw new Refused("That claim already has its old words.");
    return reworded(draft, claim, claim.was.says, claim.was.stamp, null);
  })();
  return desk.drafts.map((one) => (one === draft ? next : one));
}

/** The desk after `work`. @throws {Refused} In words, when it can't be done. */
export const apply = (desk: Desk, work: Work): Desk => ({ drafts: changed(desk, work), version: desk.version + 1 });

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
/** Whether an address is a search: its page lists sources and isn't one. */
export const isSearch = (at: string): boolean => /[?&](?:search|q|query)=/i.test(at);

/** A page the checker opened, as text. */
export interface Opened extends Source {
  readonly text: string;
}
/** The passage as it stands in one of the pages opened, with the text around it. @throws {Refused} When none has it. */
export function prove(opened: readonly Opened[], passage: string): { passage: string; around: string; source: Source } {
  if (opened.length === 0) throw new Refused("No page or file has been opened yet. Open one, then copy a passage from it.");
  const said = oneLine(passage);
  if (said.length < SHORTEST.passage) throw new Refused("That passage is too short. Copy the whole sentence that settles it.");
  if (said.length > LONGEST.passage) throw new Refused(`That passage is too long. Copy at most ${LONGEST.passage} characters that settle it.`);
  for (const { text, title, at } of opened) {
    // A page that was asked for these very words may only be repeating them.
    if (find(addressWords(at), said.replace(/[.!?]$/, "")) !== undefined) continue;
    const place = find(text, said);
    // A bullet in front belongs to the page, not to the sentence.
    if (place !== undefined) return { passage: place.words.replace(/^[-*+•]\s+/, ""), around: place.around, source: { title: clip(title, 120), at } };
  }
  throw new Refused("Those words aren't on any page or file you opened, or in the source sent with the draft. Copy a passage word for word, with nothing left out.");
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

/** Where a source is, in a few characters: a page's site, a file's name, or the name of the source sent with the draft, which has no address. */
export const siteOf = (source: Source): string => {
  if (source.at === "") return source.title;
  try {
    return new URL(source.at).hostname.replace(/^www\./, "");
  } catch {
    return source.at.split("/").at(-1) ?? source.at;
  }
};
/** The page's address, opening at the passage where the browser can. Undefined for a file. */
export function linkTo({ source, passage }: Pick<Stamp, "source" | "passage">): string | undefined {
  if (source === null || !/^https?:\/\//i.test(source.at)) return undefined;
  const words = passage.split(" ");
  const part = (from: number, to?: number) => encodeURIComponent(words.slice(from, to).join(" ")).replace(/-/g, "%2D");
  return `${source.at.split("#")[0]}#:~:text=${words.length > 10 ? `${part(0, 5)},${part(-5)}` : part(0)}`;
}

const ATTRIBUTED = ({ source, passage }: Pick<Stamp, "source" | "passage">): string => `“${passage}” ${source === null ? "" : source.at === "" || source.at === source.title ? source.title : `${source.title}, ${source.at}`}`.trim();
/** The draft to hand on, in Markdown: a number after each checked claim, the sentence and source behind it, and then every claim that nothing confirms. */
export function withSources(draft: Draft): string {
  const checked = draft.claims.filter((claim) => claim.stamp?.kind === "checked");
  const text = checked.reduceRight((now, claim, i) => `${now.slice(0, endOf(claim))} [${i + 1}]${now.slice(endOf(claim))}`, draft.text);
  const open = draft.claims.filter((claim) => claim.stamp?.kind !== "checked").map((claim) => {
    const { stamp, kept, near } = claim;
    const parts = [
      stamp === null ? "Not checked." : stamp.kind === "none" ? `No source found. ${stamp.why}${near === null ? "" : ` The closest: ${ATTRIBUTED(near)}`}` : `Disputed. ${stamp.why} ${ATTRIBUTED(stamp)}`,
      kept === null ? "" : kept.note === "" ? "Kept by the writer." : `Kept by the writer: ${kept.note}`,
    ];
    return `- “${readable(claim.says).words}” ${parts.filter(Boolean).join(" ")}`;
  });
  return [text.trimEnd(), checked.length > 0 && `Sources\n\n${checked.map((claim, i) => `${i + 1}. ${ATTRIBUTED(claim.stamp!)}`).join("\n")}`, open.length > 0 && `Not confirmed\n\n${open.join("\n")}`].filter(Boolean).join("\n\n");
}

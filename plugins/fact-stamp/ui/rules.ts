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
  /** A page's address, or a project file's path. */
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
}
export interface Draft {
  readonly id: string;
  readonly text: string;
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
  /** It had more claims than are checked. */
  readonly more: boolean;
  readonly claims: readonly Claim[];
  /** Why a stamp couldn't be decided, the last time that happened. */
  readonly trouble: string | null;
}
export interface Desk {
  readonly drafts: readonly Draft[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}

export const MOST = { drafts: 8, claims: 12 } as const;
export const LONGEST = { text: 6_000, claim: 240, passage: 400, why: 240 } as const;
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

/** What Markdown adds around words: images, footnote marks, a link's address, emphasis, headings, table lines. */
const MARKUP = /!\[[^\]]*\]\([^)]*\)|\[\\\[[^\]]*\\\]\]\([^)]*\)|\[\d{1,3}\]|\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"]*")?\)|[*_`\\[\]|~\u200b\ufeff]|(?<=^|\n)[ \t]*(?:#{1,6}|>)[ \t]+/y;
const SAME: Readonly<Record<string, string>> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "‑": "-", "−": "-" };

/** `text` as a reader sees it, without its Markdown, and where each character stood. */
export function readable(text: string): { readonly words: string; readonly at: readonly number[] } {
  let words = "";
  const at: number[] = [];
  for (let i = 0; i < text.length; ) {
    MARKUP.lastIndex = i;
    const marks = MARKUP.exec(text);
    if (marks !== null && marks[0] !== "") {
      i += marks[0].length;
      continue;
    }
    const char = /\s/.test(text[i]!) ? " " : text[i]!;
    if (char !== " " || (words !== "" && !words.endsWith(" "))) {
      words += char;
      at.push(i);
    }
    i += 1;
  }
  return { words, at };
}
/** Letter for letter the same length, so a place in it is a place in the original. */
const plain = (words: string): string => Array.from({ length: words.length }, (_, i) => SAME[words[i]!] ?? (words[i]!.toLowerCase().length === 1 ? words[i]!.toLowerCase() : words[i]!)).join("");
const bare = (phrase: string): string => plain(readable(phrase).words).trim().replace(/^["']+|["']+$/g, "").trim();
const wordy = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);

/** Where `phrase` stands in `text`, whole words only, whatever the Markdown, the quote marks and the case. The first place `free` allows. */
export function find(text: string, phrase: string, free: (start: number, end: number) => boolean = () => true): { start: number; end: number; words: string; around: string } | undefined {
  const { words, at } = readable(text);
  const hay = plain(words);
  const needle = bare(phrase);
  if (needle === "") return undefined;
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) {
    const last = i + needle.length;
    // "12 people" isn't in "112 people".
    if ((wordy(needle[0]) && wordy(hay[i - 1])) || (wordy(needle.at(-1)) && wordy(hay[last]))) continue;
    const start = at[i]!;
    const end = at[last - 1]! + 1;
    if (free(start, end)) return { start, end, words: words.slice(i, last), around: words.slice(Math.max(0, i - 400), last + 400) };
  }
  return undefined;
}

export const endOf = (claim: Claim): number => claim.start + claim.says.length;
export const tally = (draft: Draft) => {
  const count = (kind: Kind) => draft.claims.filter((claim) => claim.stamp?.kind === kind).length;
  return { checked: count("checked"), disputed: count("disputed"), none: count("none"), left: draft.claims.filter((claim) => claim.stamp === null).length };
};
/** What the stamps come to, the ones to act on first: "1 disputed, 2 checked". */
export function inShort(draft: Draft): string {
  const { checked, disputed, none } = tally(draft);
  return [disputed && `${disputed} disputed`, none && `${none} without a source`, checked && `${checked} checked`].filter(Boolean).join(", ");
}
/** A draft's first words, for a list. */
export const nameOf = (draft: Draft): string => clip(readable(draft.text).words, 70);

/** What the screens may do. A screen can't stamp: only the checker's tools can. */
export type Edit =
  | { readonly do: "add"; readonly draft: Pick<Draft, "id" | "text" | "writer" | "reply" | "conversation" | "stamper" | "at"> }
  | { readonly do: "remove"; readonly id: string }
  /** Put the suggested wording in the draft. The claim is then to be checked again. */
  | { readonly do: "reword"; readonly id: string; readonly claim: string }
  | { readonly do: "restore"; readonly id: string; readonly claim: string };
export type Work =
  | Edit
  | { readonly do: "outline"; readonly id: string; readonly claims: readonly string[] }
  /** `says` is what the claim said when it was judged. */
  | { readonly do: "stamp"; readonly id: string; readonly claim: string; readonly says: string; readonly stamp: Stamp }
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

/** `phrases` as claims of `text`, in the order they stand, and those that couldn't be. */
export function outline(text: string, phrases: readonly string[]): { claims: Claim[]; missed: string[]; more: boolean } {
  const found: { start: number; end: number }[] = [];
  const missed: string[] = [];
  for (const phrase of phrases.slice(0, MOST.claims)) {
    const place = find(text, phrase, (start, end) => found.every((one) => end <= one.start || start >= one.end));
    if (place === undefined || place.end - place.start < SHORTEST.claim || place.end - place.start > LONGEST.claim) missed.push(clip(phrase, 80));
    else found.push(place);
  }
  found.sort((a, b) => a.start - b.start);
  return { claims: found.map(({ start, end }, i) => ({ id: `c${i + 1}`, says: text.slice(start, end), start, stamp: null, was: null })), missed, more: phrases.length > MOST.claims };
}

/** `draft` with claim `id` saying `says`, and everything after it moved along. */
function reworded(draft: Draft, claim: Claim, says: string, stamp: Stamp | null, was: Claim["was"]): Draft {
  const moved = says.length - claim.says.length;
  return {
    ...draft,
    text: draft.text.slice(0, claim.start) + says + draft.text.slice(endOf(claim)),
    claims: draft.claims.map((one) => (one.id === claim.id ? { ...one, says, stamp, was } : one.start > claim.start ? { ...one, start: one.start + moved } : one)),
  };
}

function changed(desk: Desk, work: Work): readonly Draft[] {
  if (work.do === "add") {
    const { text } = work.draft;
    if (text.trim().length < SHORTEST.text) throw new Refused("That's too short to hold a claim. Send a sentence or more.");
    if (text.length > LONGEST.text) throw new Refused(`That's ${text.length.toLocaleString("en-US")} characters. Send at most ${LONGEST.text.toLocaleString("en-US")} at a time.`);
    if (desk.drafts.some((one) => one.id === work.draft.id)) return desk.drafts;
    return [{ ...work.draft, read: false, more: false, claims: [], trouble: null }, ...desk.drafts].slice(0, MOST.drafts);
  }
  const draft = draftOf(desk, work.id);
  if (work.do === "remove") return desk.drafts.filter((one) => one !== draft);
  const next = ((): Draft => {
    if (work.do === "trouble") return { ...draft, trouble: clip(work.said, 200) };
    if (work.do === "outline") {
      if (draft.read) throw new Refused("Its claims are already outlined. Check those.");
      const { claims, missed, more } = outline(draft.text, work.claims);
      if (claims.length === 0 && missed.length > 0) throw new Refused("None of those phrases stand in the draft. Copy each one exactly, word for word.");
      return { ...draft, read: true, claims, more };
    }
    const claim = claimOf(draft, work.claim);
    if (work.do === "stamp") {
      if (claim.stamp !== null) throw new Refused(`Claim ${claim.id} is already stamped.`);
      if (claim.says !== work.says) throw new Refused(`Claim ${claim.id} was reworded meanwhile. Read the draft again.`);
      return { ...draft, trouble: null, claims: draft.claims.map((one) => (one === claim ? { ...one, stamp: work.stamp } : one)) };
    }
    if (work.do === "reword") {
      if (claim.stamp?.kind !== "disputed" || claim.stamp.wording === null) throw new Refused("There is no other wording for that claim any more.");
      return reworded(draft, claim, claim.stamp.wording, null, claim.was ?? { says: claim.says, stamp: claim.stamp });
    }
    if (claim.was === null) throw new Refused("That claim already has its old words.");
    return reworded(draft, claim, claim.was.says, claim.was.stamp, null);
  })();
  return desk.drafts.map((one) => (one === draft ? next : one));
}

/** The desk after `work`. @throws {Refused} In words, when it can't be done. */
export const apply = (desk: Desk, work: Work): Desk => ({ drafts: changed(desk, work), version: desk.version + 1 });

/** `wording` shaped to stand where `says` does: its first letter and its end follow the claim's. Null when it says nothing new, or too much. */
export function fitting(wording: string, says: string): string | null {
  const line = oneLine(wording).replace(/^["“]|["”]$/g, "");
  const ended = /[.!?]$/.test(says) ? line : line.replace(/[.!]+$/, "");
  const fit = /^\p{Lu}/u.test(says) ? ended.slice(0, 1).toUpperCase() + ended.slice(1) : ended;
  return fit === "" || fit === oneLine(says) || fit.length > LONGEST.claim ? null : fit;
}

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
    const place = find(text, said);
    if (place !== undefined) return { passage: place.words, around: place.around, source: { title: clip(title, 120), at } };
  }
  throw new Refused("Those words aren't on any page or file you opened. Copy a passage word for word, with nothing left out.");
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

/** Where a source is, in a few characters: a page's site, or a file's name. */
export const siteOf = (source: Source): string => {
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

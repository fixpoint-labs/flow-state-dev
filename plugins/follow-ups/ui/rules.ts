/**
 * The rules of the record: what counts as a promise the notes really hold, what may change it, and how
 * it is sorted and written out. Pure, and used on both sides: the server stores by them, the screens draw by them.
 */

/** The owner of what the user promised. `null` is an owner the notes don't name. */
export const ME = "me";
export type Status = "proposed" | "open" | "done" | "dropped" | "skipped";
/** Words in the notes, on the day they were said. */
export interface Said {
  readonly note: string;
  readonly day: string;
  readonly quote: string;
}
export interface Move {
  readonly from: string | null;
  readonly to: string | null;
  /** The words that moved it, or `null` when the user did. */
  readonly said: Said | null;
}
export interface Promised {
  readonly id: string;
  readonly who: string | null;
  readonly what: string;
  /** Who it is for, when the notes say. */
  readonly to: string | null;
  readonly due: string | null;
  /** The notes' own words for the date. */
  readonly words: string | null;
  readonly status: Status;
  /** The day it was promised. */
  readonly day: string;
  /** Where it was said, first to last. Empty for one the user typed. */
  readonly said: readonly Said[];
  readonly moves: readonly Move[];
  readonly closed: { readonly day: string; readonly said: Said | null } | null;
  /** The days the user said they sent a nudge. */
  readonly nudged: readonly string[];
}
export const CHANGES = ["done", "dropped", "moved"] as const;
/** What later notes say about an open promise, until the user says yes or no. */
export interface Change {
  readonly id: string;
  readonly promise: string;
  readonly kind: (typeof CHANGES)[number];
  readonly due: string | null;
  readonly words: string | null;
  readonly said: Said;
}
export interface Note {
  readonly id: string;
  readonly title: string;
  /** The day of the meeting. */
  readonly day: string;
  /** When reading it began. */
  readonly at: number;
  readonly state: "reading" | "read" | "failed";
  readonly found: Found | null;
}
/** What reading some notes came to. `left`: left out, because their words weren't in the notes. */
export interface Found {
  readonly fresh: number;
  readonly changes: number;
  readonly again: number;
  readonly left: number;
}
/** The record's last step the user can take back: what it touched, as it was before. */
export interface Undo {
  /** The version that step made. */
  readonly of: number;
  readonly promises: readonly Promised[];
  readonly changes: readonly Change[];
}
export interface Book {
  /** The user's name as notes write it, with other spellings. */
  readonly me: readonly string[];
  readonly notes: readonly Note[];
  readonly promises: readonly Promised[];
  readonly changes: readonly Change[];
  readonly undo: Undo | null;
  /** All of it is the sample. */
  readonly sample: boolean;
  /** The last number given out as an id. */
  readonly last: number;
  readonly version: number;
}
export const EMPTY: Book = { me: [], notes: [], promises: [], changes: [], undo: null, sample: false, last: 0, version: 0 };
export const LONGEST = { text: 100_000, what: 160, who: 60, title: 80, quote: 600, words: 60, names: 5 } as const;
/** Past these, new notes and promises are refused: the whole list is read and stored as one record. */
export const MOST = { promises: 600, notes: 300 } as const;
/** Reading that takes longer than this was cut off. */
const TOO_LONG = 4 * 60_000;

/** Said to the user as it is. */
export class Refused extends Error {}
export const BUSY = "Other notes are still being read. Try again in a moment.";

// --- Days ----------------------------------------------------------------------------------------

const DAY = 86_400_000;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (time: number) => new Date(time).toISOString().slice(0, 10);
/** A real day as `2026-12-23`, and within reach of anything a meeting plans. */
export const isDay = (text: unknown): text is string => typeof text === "string" && /^20\d\d-\d\d-\d\d$/.test(text) && !Number.isNaN(at(text)) && iso(at(text)) === text;
export const plusDays = (day: string, days: number): string => iso(at(day) + days * DAY);
export const daysBetween = (from: string, to: string): number => Math.round((at(to) - at(from)) / DAY);
/** The user's own day, not the server's. */
export const dayOf = (time: Date): string => `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;
const show = (day: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(at(day)).replace(",", "");
/** `Fri 12 Dec`, with the year when it isn't `today`'s. */
export const dayText = (day: string, today: string): string => show(day, { weekday: "short", day: "numeric", month: "short", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) });
export const weekday = (day: string): string => show(day, { weekday: "long" });

// --- Words in the notes --------------------------------------------------------------------------

const SAME: Readonly<Record<string, string>> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-", "‑": "-", "‹": "<" };
/** `text` without what a model changes when it copies: case, spacing, curly quotes and Markdown marks. `from` maps each character back. */
function bare(text: string): { words: string; from: number[] } {
  let words = "";
  const from: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (/[*_`#]/.test(char)) continue;
    const plain = /\s/.test(char) ? " " : (SAME[char] ?? char.toLowerCase());
    if (plain === " " && (words === "" || words.endsWith(" "))) continue;
    // One character can lower to two.
    for (const part of plain) {
      words += part;
      from.push(i);
    }
  }
  return { words: words.trimEnd(), from };
}
const isWord = (char: string | undefined) => char !== undefined && /[\p{L}\p{N}]/u.test(char);

interface Place {
  readonly start: number;
  readonly end: number;
}
/** Everywhere `quote` stands in the text `hay` was made of, word for word. Its lines, and parts joined by "...", must follow one another closely. */
function* places(hay: ReturnType<typeof bare>, quote: string): Generator<Place> {
  const parts = quote
    .normalize("NFC")
    .replace(/\[old\]/g, " ")
    .split(/\s*(?:\.{3}|…|\n)\s*/)
    .map((part) => bare(part.replace(/^[\s"“'‘]+|[\s"”'’]+$/g, "")).words)
    .filter((part) => part !== "");
  if (parts.join("").length < 3) return;
  const next = (part: string, from: number) => {
    let found = hay.words.indexOf(part, from);
    // Never half a word: "Sam" isn't in "same".
    while (found !== -1 && ((isWord(part[0]) && isWord(hay.words[found - 1])) || (isWord(part.at(-1)) && isWord(hay.words[found + part.length])))) found = hay.words.indexOf(part, found + 1);
    return found;
  };
  for (let start = next(parts[0]!, 0); start !== -1; start = next(parts[0]!, start + 1)) {
    let end = start + parts[0]!.length;
    for (const part of parts.slice(1)) {
      const found = next(part, end);
      if (found === -1) return;
      end = found + part.length;
    }
    if (end - start <= LONGEST.quote) yield { start: hay.from[start]!, end: hay.from[end - 1]! + 1 };
  }
}
/** The first place `quote` stands in `text`. */
export const locate = (text: string, quote: string): Place | undefined => places(bare(text), quote).next().value ?? undefined;

const lineOf = (line: string) => bare(line).words.trim();
/**
 * Which lines of `text` stood in `earlier` notes too, in runs of three or more: a document that grows
 * from meeting to meeting is pasted whole each time.
 */
export function oldLines(text: string, earlier: readonly string[]): boolean[] {
  const filled = (from: string) => from.split("\n").map(lineOf).flatMap((line, i) => (line === "" ? [] : [{ line, i }]));
  const runs = new Set<string>();
  for (const one of earlier) filled(one).forEach((_, i, all) => i + 2 < all.length && runs.add(`${all[i]!.line}\n${all[i + 1]!.line}\n${all[i + 2]!.line}`));
  const old = text.split("\n").map((line) => lineOf(line) === "");
  filled(text).forEach((_, i, all) => {
    if (i + 2 < all.length && runs.has(`${all[i]!.line}\n${all[i + 1]!.line}\n${all[i + 2]!.line}`)) for (const { i: line } of all.slice(i, i + 3)) old[line] = true;
  });
  return old;
}
/** Whether any of `text` from `start` to `end` is on a line that is new. */
function touchesNew(text: string, old: readonly boolean[], { start, end }: Place): boolean {
  const first = text.slice(0, start).split("\n").length - 1;
  const last = first + text.slice(start, end).split("\n").length - 1;
  return old.slice(first, last + 1).some((is) => !is);
}

/** A transcript file as notes: without cue numbers and times, and with each speaker's name in front. */
export function plainTranscript(text: string): string {
  const lines = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const isTime = (at: number) => /^[\d:,.]+\s+-->\s+[\d:,.]+/.test(lines[at] ?? "");
  if (!lines.some((_, at) => isTime(at))) return lines.join("\n");
  return lines
    .filter((one, at) => !isTime(at) && !(isTime(at + 1) && /^\S+$/.test(one)) && !/^WEBVTT/.test(one) && one.trim() !== "")
    .map((one) => one.replace(/<v ([^>]+)>/g, "$1: ").replace(/<[^>]+>/g, ""))
    .join("\n");
}

/** Notes as they are kept: one way of writing an accent, and no characters that nobody sees. */
export const clean = (text: string): string => text.normalize("NFC").replace(/[\u200B\u2060\uFEFF]/g, "");
/** A name for notes that came without one: their first line, when it reads like a title. */
export function titleOf(text: string): string {
  const first = (text.split("\n").find((one) => one.trim() !== "") ?? "").replace(/^[#*\s]+|[*\s]+$/g, "");
  return first.length <= 60 && !/[:.?!,]|^[-•]/.test(first) ? first : "";
}

// --- What a reading comes to ---------------------------------------------------------------------

/** What the model says it found. Nothing in it is believed until `weigh` has looked. */
/** What a model answers. "" is none. */
export interface Reading {
  readonly promises: readonly { who: string; what: string; to: string; due_words: string; due: string; section_day: string; quote: string }[];
  readonly updates: readonly { promise: string; change: "done" | "dropped" | "moved" | "mentioned"; due_words: string; due: string; section_day: string; quote: string }[];
}
export interface Weighed {
  readonly fresh: readonly Omit<Promised, "id">[];
  readonly changes: readonly Omit<Change, "id">[];
  /** Said again, with nothing changed. */
  readonly again: readonly { readonly promise: string; readonly said: Said }[];
  readonly left: number;
}

const line = (text: string, most: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= most ? flat : `${flat.slice(0, most - 1).trimEnd()}…`;
};
const same = (a: string, b: string) => bare(a).words === bare(b).words;
/** The day a promise was last heard of. */
export const lastHeard = (one: Promised): string => [...one.said.map((said) => said.day), ...one.moves.flatMap((move) => move.said?.day ?? [])].reduce((a, b) => (a > b ? a : b), one.day);
const isLive = (one: Promised) => one.status === "open" || one.status === "proposed";
/** The promises that notes of `day` can say something about: made by then, and not heard of since. */
export const openOn = (book: Book, day: string): Promised[] => book.promises.filter((one) => isLive(one) && lastHeard(one) <= day);

/** `name` as the record already writes it, or `ME` for the user. */
export function nameIn(book: Book, name: string | null): string | null {
  const flat = line((name ?? "").replace(/^@/, ""), LONGEST.who);
  if (flat === "") return null;
  if ([ME, "you", "i", "myself", ...book.me].some((mine) => same(mine, flat))) return ME;
  return known(book).find((one) => same(one, flat)) ?? flat;
}

/** Keep of `reading` only what the notes bear out. */
export function weigh(book: Book, note: Pick<Note, "id" | "day">, text: string, old: readonly boolean[], reading: Reading): Weighed {
  let left = 0;
  const hay = bare(text);
  const said = (one: { quote: string; section_day: string }): { said: Said; place: Place } | undefined => {
    const found = [...places(hay, one.quote)];
    if (found.length === 0) left += 1;
    // The same sentence can stand in the old part and again in the new one.
    const place = found.find((each) => touchesNew(text, old, each));
    if (place === undefined) return undefined;
    return { said: { note: note.id, day: isDay(one.section_day) && one.section_day <= note.day ? one.section_day : note.day, quote: text.slice(place.start, place.end) }, place };
  };
  // A date needs words of its own, in the sentence or near it (a heading above, an answer below), or it is the model's guess.
  const date = (one: { due: string; due_words: string }, { said, place }: { said: Said; place: Place }) => {
    const [first, last] = [place.start, place.end].map((to) => text.slice(0, to).split("\n").length - 1) as [number, number];
    const near = text.split("\n").slice(Math.max(0, first - 10), last + 3).join("\n");
    const words = one.due_words.trim() === "" ? undefined : locate(near, one.due_words);
    // Promised already late can be true. Long before the promise, the model took the wrong year.
    const ahead = isDay(one.due) ? daysBetween(said.day, one.due) : NaN;
    if (words === undefined || !(ahead >= -31 && ahead <= 366)) return { due: null, words: null };
    return { due: one.due, words: line(near.slice(words.start, words.end), LONGEST.words) };
  };
  const live = book.promises.filter(isLive);
  const news = new Map<string, { change: Omit<Change, "id">; start: number }>();
  const again: { promise: string; said: Said; start: number }[] = [];
  for (const one of reading.updates) {
    const promise = openOn(book, note.day).find((open) => open.id === one.promise);
    const heard = said(one);
    if (promise === undefined || heard === undefined || heard.said.day < lastHeard(promise)) continue;
    if (promise.said.some((before) => before.day === heard.said.day && same(before.quote, heard.said.quote))) continue;
    const { due, words } = date(one, heard);
    const change =
      one.change === "done" || one.change === "dropped"
        ? { promise: promise.id, kind: one.change, due: null, words: null, said: heard.said }
        : one.change === "moved" && due !== null && due !== promise.due
          ? { promise: promise.id, kind: one.change, due, words, said: heard.said }
          : undefined;
    if (change === undefined) again.push({ promise: promise.id, said: heard.said, start: heard.place.start });
    else {
      // The last word counts: "slips to Thursday", and further down "just sent it".
      const before = news.get(promise.id);
      const later = before === undefined || heard.said.day > before.change.said.day || (heard.said.day === before.change.said.day && heard.place.start > before.start);
      if (later) news.set(promise.id, { change, start: heard.place.start });
    }
  }
  // Of what was only said again, news leaves what came after it: "sent it", and further down "finance has nothing yet".
  const after = (one: (typeof again)[number]) => {
    const than = news.get(one.promise);
    return than === undefined || one.said.day > than.change.said.day || (one.said.day === than.change.said.day && one.start > than.start);
  };
  const changes = [...news.values()].map((one) => one.change);
  const fresh: Omit<Promised, "id">[] = [];
  for (const one of reading.promises) {
    const heard = said(one);
    const what = line(one.what, LONGEST.what).replace(/\.$/, "");
    if (heard === undefined || what === "") continue;
    const who = nameIn(book, one.who);
    const twin = (other: Omit<Promised, "id">) => other.who === who && other.said.some((before) => same(before.quote, heard.said.quote)) && (same(other.what, what) || !fresh.includes(other));
    if (live.some(twin) || fresh.some(twin)) continue;
    fresh.push({ who, what, to: nameIn(book, one.to), ...date(one, heard), status: "proposed", day: heard.said.day, said: [heard.said], moves: [], closed: null, nudged: [] });
  }
  return { fresh, changes, again: again.filter(after).map(({ promise, said }) => ({ promise, said })), left };
}

// --- What can be done to the record --------------------------------------------------------------

export type Act =
  | { readonly do: "read"; readonly id: string; readonly title: string; readonly day: string; readonly me: string }
  | { readonly do: "again"; readonly id: string }
  | { readonly do: "found"; readonly id: string; readonly at: number; readonly weighed: Weighed }
  | { readonly do: "failed"; readonly id: string; readonly at: number }
  | { readonly do: "forget"; readonly id: string }
  | { readonly do: "add"; readonly who: string | null; readonly what: string; readonly due: string | null; readonly day: string }
  | { readonly do: "edit"; readonly id: string; readonly who?: string | null; readonly what?: string; readonly due?: string | null }
  | { readonly do: "confirm"; readonly ids: readonly string[] }
  | { readonly do: "skip"; readonly id: string }
  | { readonly do: "accept"; readonly change: string; readonly as?: "done" | "dropped" }
  | { readonly do: "dismiss"; readonly change: string }
  | { readonly do: "close"; readonly id: string; readonly as: "done" | "dropped"; readonly day: string }
  | { readonly do: "reopen"; readonly id: string }
  | { readonly do: "undo"; readonly of: number }
  | { readonly do: "prune" }
  | { readonly do: "nudged"; readonly ids: readonly string[]; readonly day: string }
  | { readonly do: "rename"; readonly from: string; readonly to: string }
  | { readonly do: "sample"; readonly book: Book }
  | { readonly do: "clear" };

export const isReading = (note: Note, now: number): boolean => note.state === "reading" && now - note.at < TOO_LONG;
/** Notes nobody finished reading: the model failed, or the app was closed meanwhile. */
export const isStuck = (note: Note, now: number): boolean => note.state === "failed" || (note.state === "reading" && !isReading(note, now));

const UNDONE: readonly Act["do"][] = ["confirm", "skip", "accept", "dismiss", "close", "nudged"];
/** `book` after `act`, or a `Refused` that says why not. */
export function apply(book: Book, act: Act, now: number): Book {
  const after = decided(book, act, now);
  const touched = (one: Promised) => after.promises.find((same) => same.id === one.id) !== one;
  if (UNDONE.includes(act.do)) {
    const promises = book.promises.filter(touched);
    return { ...after, undo: { of: after.version, promises, changes: book.changes.filter((one) => !after.changes.includes(one)) } };
  }
  // It can be taken back while nothing else has happened to what it touched.
  const { undo } = book;
  const same = undo !== null && act.do !== "undo" && act.do !== "forget" && undo.promises.every(({ id }) => {
    const [was, is] = [book, after].map((from) => [from.promises.find((one) => one.id === id), from.changes.find((one) => one.promise === id)]);
    return was![0] === is![0] && was![1] === is![1];
  });
  return after === book ? book : { ...after, undo: same ? undo : null };
}
function decided(book: Book, act: Act, now: number): Book {
  const next = (part: Partial<Book>): Book => ({ ...book, ...part, version: book.version + 1 });
  const real = book.sample ? { ...EMPTY, last: book.last, version: book.version } : book;
  const promise = (id: string) => {
    const found = book.promises.find((one) => one.id === id);
    if (found === undefined) throw new Refused("That one isn't here any more.");
    return found;
  };
  const put = (id: string, part: Partial<Promised>) => book.promises.map((one) => (one.id === id ? { ...one, ...part } : one));
  const without = (id: string) => book.changes.filter((change) => change.promise !== id);
  const note = (id: string) => {
    const found = book.notes.find((one) => one.id === id);
    if (found === undefined) throw new Refused("Those notes aren't here any more.");
    return found;
  };
  const day = (text: string | null) => {
    if (text !== null && !isDay(text)) throw new Refused("That isn't a date.");
    return text;
  };
  const oneAtATime = (from: Book) => {
    if (from.notes.some((one) => isReading(one, now))) throw new Refused(BUSY);
  };
  const task = (text: string) => {
    const flat = text.replace(/\s+/g, " ").trim();
    if (flat === "") throw new Refused("Say what was promised.");
    if (flat.length > LONGEST.what) throw new Refused(`Keep it to ${LONGEST.what} characters.`);
    return flat;
  };
  // Asked before a model reads, not after: what it found is kept, even when that goes a little over.
  const hasRoom = (from: Book) => {
    if (from.promises.length >= MOST.promises) throw new Refused(`Follow-ups holds ${MOST.promises} promises. Delete the closed ones first, under Notes and export.`);
  };

  switch (act.do) {
    case "read": {
      oneAtATime(real);
      hasRoom(real);
      if (real.notes.length >= MOST.notes) throw new Refused(`Follow-ups holds ${MOST.notes} notes. Delete some first.`);
      if (real.notes.some((one) => one.id === act.id)) throw new Refused("These notes are already here.");
      day(act.day);
      const me = act.me.split(",").map((name) => line(name, LONGEST.who)).filter((name) => name !== "").slice(0, LONGEST.names);
      const fresh: Note = { id: act.id, title: line(act.title, LONGEST.title) || "Meeting notes", day: act.day, at: now, state: "reading", found: null };
      return { ...real, me: me.length === 0 ? real.me : me, notes: [...real.notes, fresh], version: book.version + 1 };
    }
    case "again": {
      if (!isStuck(note(act.id), now)) throw new Refused("Those notes have been read.");
      oneAtATime(book);
      hasRoom(book);
      return next({ notes: book.notes.map((one) => (one.id === act.id ? { ...one, state: "reading", at: now } : one)) });
    }
    case "found": {
      const read = book.notes.find((one) => one.id === act.id);
      // Deleted, or being read again, since this reading began.
      if (read === undefined || read.state !== "reading" || read.at !== act.at) return book;
      const { fresh, left } = act.weighed;
      // What the user did meanwhile stands, and so does newer news that still waits.
      const live = (id: string) => book.promises.some((one) => one.id === id && isLive(one));
      const changes = act.weighed.changes.filter((one) => live(one.promise) && !book.changes.some((before) => before.promise === one.promise && before.said.day > one.said.day));
      const again = act.weighed.again.filter((one) => live(one.promise));
      let last = book.last;
      const added = fresh.map((one) => ({ ...one, id: `p${(last += 1)}` }));
      const kept = book.changes.filter((before) => !changes.some((one) => one.promise === before.promise));
      return next({
        promises: [
          ...book.promises.map((one) => {
            const more = again.filter((each) => each.promise === one.id).map((each) => each.said);
            return more.length === 0 ? one : { ...one, said: [...one.said, ...more] };
          }),
          ...added,
        ],
        changes: [...kept, ...changes.map((one) => ({ ...one, id: `c${(last += 1)}` }))],
        notes: book.notes.map((one) => (one.id === act.id ? { ...one, state: "read", found: { fresh: added.length, changes: changes.length, again: again.length, left } } : one)),
        last,
      });
    }
    case "failed":
      return next({ notes: book.notes.map((one) => (one.id === act.id && one.state === "reading" && one.at === act.at ? { ...one, state: "failed" } : one)) });
    case "forget": {
      note(act.id);
      // What was confirmed stays, with its sentence. What waits for a yes goes with the notes.
      const gone = new Set(book.promises.filter((one) => (one.status === "proposed" || one.status === "skipped") && one.said[0]?.note === act.id).map((one) => one.id));
      return next({
        notes: book.notes.filter((one) => one.id !== act.id),
        promises: book.promises.filter((one) => !gone.has(one.id)),
        changes: book.changes.filter((one) => one.said.note !== act.id && !gone.has(one.promise)),
      });
    }
    case "add": {
      hasRoom(real);
      const last = real.last + 1;
      const added: Promised = { id: `p${last}`, who: nameIn(real, act.who), what: task(act.what), to: null, due: day(act.due), words: null, status: "open", day: day(act.day)!, said: [], moves: [], closed: null, nudged: [] };
      return { ...real, promises: [...real.promises, added], last, version: book.version + 1 };
    }
    case "edit": {
      const before = promise(act.id);
      const due = act.due === undefined ? before.due : day(act.due);
      const moved = due !== before.due;
      // A date set before the first yes corrects the reading; after it, the promise moved.
      const moves = moved && before.status === "open" ? [...before.moves, { from: before.due, to: due, said: null }] : before.moves;
      return next({ promises: put(act.id, { who: act.who === undefined ? before.who : nameIn(book, act.who), what: act.what === undefined ? before.what : task(act.what), due, words: moved ? null : before.words, moves }) });
    }
    case "confirm": {
      const waiting = new Set(act.ids);
      return next({ promises: book.promises.map((one) => (waiting.has(one.id) && one.status === "proposed" ? { ...one, status: "open" } : one)) });
    }
    case "skip":
      if (promise(act.id).status !== "proposed") throw new Refused("That one is already on your list.");
      return next({ promises: put(act.id, { status: "skipped" }), changes: without(act.id) });
    case "accept": {
      const change = book.changes.find((one) => one.id === act.change);
      if (change === undefined) throw new Refused("That one is already settled.");
      const before = promise(change.promise);
      const { due, words, said } = change;
      const kind = act.as ?? change.kind;
      const part: Partial<Promised> = kind === "moved" ? { status: "open", due, words, moves: [...before.moves, { from: before.due, to: due, said }] } : { status: kind, closed: { day: said.day, said } };
      return next({ promises: put(before.id, part), changes: without(before.id) });
    }
    case "dismiss": {
      const change = book.changes.find((one) => one.id === act.change);
      if (change === undefined) throw new Refused("That one is already settled.");
      // Heard all the same, so the same words aren't put forward again.
      const before = promise(change.promise);
      return next({ promises: put(before.id, { said: [...before.said, change.said] }), changes: book.changes.filter((one) => one.id !== act.change) });
    }
    case "close":
      if (!isLive(promise(act.id))) throw new Refused("That one is already closed.");
      return next({ promises: put(act.id, { status: act.as, closed: { day: day(act.day)!, said: null } }), changes: without(act.id) });
    case "reopen": {
      const before = promise(act.id);
      if (isLive(before)) throw new Refused("That one is already open.");
      return next({ promises: put(act.id, { status: "open", closed: null, said: before.closed?.said == null ? before.said : [...before.said, before.closed.said] }) });
    }
    case "undo": {
      const { undo } = book;
      if (undo === null || undo.of !== act.of) throw new Refused("Something else has changed since, so that can't be undone.");
      return next({ promises: book.promises.map((one) => undo.promises.find((was) => was.id === one.id) ?? one), changes: [...book.changes, ...undo.changes].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1))) });
    }
    case "prune": {
      const kept = book.promises.filter((one) => isLive(one));
      return next({ promises: kept, changes: book.changes.filter((change) => kept.some((one) => one.id === change.promise)) });
    }
    case "nudged": {
      const sent = new Set(act.ids);
      const on = day(act.day)!;
      return next({ promises: book.promises.map((one) => (sent.has(one.id) && !one.nudged.includes(on) ? { ...one, nudged: [...one.nudged, on] } : one)) });
    }
    case "rename": {
      const to = nameIn(book, act.to);
      if (to === null) throw new Refused("Give them a name.");
      const named = (who: string | null) => {
        if (who === null || who === ME) return who;
        if (same(who, act.from)) return to;
        const owners = ownersOf(who);
        return to !== ME && owners.some((one) => same(one, act.from)) ? owners.map((one) => (same(one, act.from) ? to : one)).join(" + ") : who;
      };
      return next({ promises: book.promises.map((one) => ({ ...one, who: named(one.who), to: named(one.to) })) });
    }
    case "sample":
      if (book.notes.length > 0 || book.promises.length > 0) throw new Refused("The sample never goes over your own follow-ups.");
      return { ...act.book, last: Math.max(act.book.last, book.last), version: book.version + 1 };
    case "clear":
      // Numbers aren't given out twice: an old address or window would open another promise.
      return { ...EMPTY, last: book.last, version: book.version + 1 };
  }
}

// --- What the screens show -----------------------------------------------------------------------

/** "JB + Marta" is two people. "Smith, John", "R&D" and "Sales and Marketing" are one name each. */
export const ownersOf = (who: string): string[] => who.split(/\s+\+\s+/).filter((one) => one !== "");
const sorted = (names: readonly string[]) => [...new Set(names)].sort((a, b) => a.localeCompare(b));
const isName = (who: string | null): who is string => who !== null && who !== ME;
/** Every name the record writes, to write the next one the same way. */
export const known = (book: Book): string[] => sorted(book.promises.filter((one) => one.status !== "skipped").flatMap((one) => [one.who, one.to]).filter(isName));
/** Who promised something, one by one. "marta" and "Marta" are the same one. */
export function people(book: Book): string[] {
  const names = sorted(book.promises.filter((one) => one.status !== "skipped").map((one) => one.who).filter(isName).flatMap(ownersOf));
  const best = (name: string) => names.filter((one) => same(one, name)).find((one) => one !== one.toLowerCase()) ?? name;
  return [...new Set(names.map(best))];
}

export type Whose = "all" | "mine" | "theirs" | "nobody" | { readonly name: string };
export function isWhose({ who, to }: Promised, whose: Whose): boolean {
  if (typeof whose === "object") return [...(isName(to) ? [to] : []), ...(isName(who) ? ownersOf(who) : [])].some((one) => same(one, whose.name));
  return whose === "all" || (whose === "mine" ? who === ME : whose === "nobody" ? who === null : isName(who));
}
/** The record without the promises that have news waiting: what those are now is the news. */
export const settled = (book: Book): Book => ({ ...book, promises: book.promises.filter((one) => !book.changes.some((change) => change.promise === one.id)) });

export const GROUPS = ["Late", "Next 7 days", "Later", "No date"] as const;
export type Group = (typeof GROUPS)[number];
export const groupOf = (one: Promised, today: string): Group => (one.due === null ? "No date" : one.due < today ? "Late" : one.due <= plusDays(today, 7) ? "Next 7 days" : "Later");
/** The open promises of `whose`, grouped, the most pressing first. */
export function listed(book: Book, whose: Whose, today: string): { group: Group; promises: Promised[] }[] {
  const open = book.promises.filter((one) => one.status === "open" && isWhose(one, whose)).sort((a, b) => (a.due ?? a.day).localeCompare(b.due ?? b.day));
  return GROUPS.map((group) => ({ group, promises: open.filter((one) => groupOf(one, today) === group) })).filter((one) => one.promises.length > 0);
}
export const closedOf = (book: Book, whose: Whose): Promised[] =>
  book.promises.filter((one) => (one.status === "done" || one.status === "dropped") && isWhose(one, whose)).sort((a, b) => b.closed!.day.localeCompare(a.closed!.day));
export const waiting = (book: Book): { changes: Change[]; fresh: Promised[] } => ({
  changes: [...book.changes],
  fresh: book.promises.filter((one) => one.status === "proposed" && !book.changes.some((change) => change.promise === one.id)),
});

/** What was said of `promise` after the news of it, without settling it. On one day, notes count in the order they were added. */
export function saidSince(book: Book, promise: Promised, { said: news }: Change): Said | undefined {
  const last = promise.said.at(-1);
  if (last === undefined || last.day < news.day) return undefined;
  const at = (said: Said) => book.notes.findIndex((note) => note.id === said.note);
  // From the notes that brought the news, only what came after it is kept.
  return last.day > news.day || at(last) >= at(news) ? last : undefined;
}

/** How far off a due day is, in words. */
export function dueText(due: string, today: string): string {
  const days = daysBetween(today, due);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "1 day late";
  return days < 0 ? `${-days} days late` : dayText(due, today);
}
/** What presses most, each with the part of the list it is in. */
export function pressing(book: Book, today: string): { group: Group | "Updates"; text: string }[] {
  const groups = listed(settled(book), "all", today);
  const count = (group: Group) => groups.find((one) => one.group === group)?.promises.length ?? 0;
  const [news, late, soon] = [book.changes.length, count("Late"), count("Next 7 days")];
  return [
    ...(news > 0 ? [{ group: "Updates" as const, text: `${news} ${news === 1 ? "update" : "updates"} from your notes` }] : []),
    ...(late > 0 ? [{ group: "Late" as const, text: `${late} late` }] : []),
    ...(soon > 0 ? [{ group: "Next 7 days" as const, text: `${soon} due in the next 7 days` }] : []),
  ];
}
/** What My Work shows on the day a promise is due and after, the oldest first. A moved promise is a new item, so one the user set aside comes back. */
export const dueItems = (book: Book): { id: string; title: string; why: string; item: string; from: string }[] =>
  (book.sample ? [] : settled(book).promises)
    .flatMap((one) => (one.status === "open" && one.due !== null ? [{ ...one, due: one.due }] : []))
    .sort((a, b) => a.due.localeCompare(b.due) || Number(b.who === ME) - Number(a.who === ME))
    .map(({ id, who, what, to, due }) => {
      const by = `by ${dayText(due, due)}`;
      const why = who === ME ? `You promised this${isName(to) ? ` to ${to}` : ""} ${by}.` : who === null ? `Nobody owns this, and it is needed ${by}.` : `${who} promised this ${by}. Has it come?`;
      return { id: `${id}-${due}`, title: capital(what), why, item: id, from: due };
    });

// --- Writing it out ------------------------------------------------------------------------------

/** What `who` owes the user that is worth a word now: late or due within the week, else all that is open. Always with the one named by `about`. */
export function toNudge(book: Book, who: string, today: string, about?: string): Promised[] {
  const open = listed(settled(book), "theirs", today).flatMap((one) => one.promises).filter((one) => one.who === who);
  const presses = (one: Promised) => one.due !== null && one.due <= plusDays(today, 7);
  return open.some(presses) ? open.filter((one) => presses(one) || one.id === about) : open;
}
/** A message about `promises`, from the record's own words. No model writes it, so it says nothing that isn't recorded. */
export function nudge(who: string, promises: readonly Promised[], today: string, from: string | undefined): string {
  const when = (one: Promised) => (one.due === null ? "no date yet" : one.due < today ? `was due ${dayText(one.due, today)}` : `due ${dayText(one.due, today)}`);
  const items = promises.map((one) => `- ${capital(one.what)} (${when(one)})`);
  const many = promises.length > 1;
  return [`Hi ${ownersOf(who).map((one) => one.split(" ")[0]).join(" and ")},`, "", `Checking in on ${many ? "a few things" : "one thing"} from our notes:`, "", ...items, "", many ? "Where are these? If a date needs to move, give me the new one and I'll note it." : "Where is this? If the date needs to move, give me the new one and I'll note it.", "", "Thanks", ...(from === undefined ? [] : [from])].join("\n");
}
export const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const nameOf = (who: string | null): string => (who === null ? "No owner" : who === ME ? "You" : who);

const COLUMNS = ["What", "Who", "Due", "Status", "Promised", "Closed", "Times moved", "Said"] as const;
const cells = (one: Promised): string[] => [capital(one.what), nameOf(one.who), one.due ?? "", capital(one.status), one.day, one.closed?.day ?? "", String(one.moves.length), one.said[0]?.quote.replace(/\s+/g, " ") ?? ""];
const kept = (book: Book) => book.promises.filter((one) => one.status === "open" || one.status === "done" || one.status === "dropped").sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
/** A spreadsheet runs a cell that starts like a formula, and these words come from anywhere. */
const cell = (text: string) => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
export const toCsv = (book: Book): string => [COLUMNS as readonly string[], ...kept(book).map(cells)].map((row) => row.map(cell).join(",")).join("\r\n");
/** The open list of `whose` as Markdown, for a mail or an agenda. */
export const toMarkdown = (book: Book, whose: Whose, today: string): string =>
  listed(book, whose, today)
    .map(({ group, promises }) => [`**${group}**`, "", ...promises.map((one) => `- ${nameOf(one.who)}: ${capital(one.what)}${one.due === null ? "" : ` (${dayText(one.due, today)})`}`)].join("\n"))
    .join("\n\n");

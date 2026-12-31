/** What the hub holds, and the pure rules over it. The screens and the kit share this file, so it imports nothing. */

/** What a capture is, as whoever kept it guessed. Filing decides what it becomes. */
export const KINDS = ["thought", "journal", "task", "memory", "goal", "decision", "topic"] as const;
export type Kind = (typeof KINDS)[number];
/** What a note is about. */
export const TYPES = ["topic", "project", "person", "decision", "goal", "memory", "journal"] as const;
export type Type = (typeof TYPES)[number];

export const MOST = { captures: 5_000, notes: 2_000, work: 200, batch: 40, letters: 40_000, listed: 60, past: 10, jobs: 15 } as const;
export const LONGEST = { text: 20_000, situation: 4_000, topic: 2_000, name: 120, title: 140, about: 280, body: 40_000, tag: 40, tags: 12, goal: 2_000 } as const;

/** One thing that was said or thought, word for word. It is never changed after, only moved. */
export interface Capture {
  readonly id: string;
  readonly kind: Kind;
  readonly text: string;
  /** What was going on when it came up. */
  readonly situation: string;
  /** The conversation it belongs to, and what that was about. */
  readonly conversation: string;
  readonly topic: string;
  readonly by: "you" | "reply" | "teammate" | "outside";
  /** Who or what kept it: a teammate's name, "Claude", "Cursor". */
  readonly name: string;
  readonly at: number;
  /** When it happened, if not when it was kept. */
  readonly occurred: string | null;
  readonly state: "waiting" | "filed" | "aside";
  /** The notes it went into. */
  readonly notes: readonly string[];
  /** Why it was set aside. */
  readonly why: string;
  readonly sample: boolean;
}
export interface Past {
  readonly version: number;
  readonly title: string;
  readonly body: string;
  readonly at: number;
  readonly by: "you" | "librarian";
}
export interface Note {
  readonly id: string;
  readonly title: string;
  readonly type: Type;
  /** The note in one or two sentences: what a list and a search show. */
  readonly about: string;
  readonly tags: readonly string[];
  readonly body: string;
  readonly links: readonly string[];
  /** The captures it was made from. */
  readonly sources: readonly string[];
  readonly made: number;
  readonly changed: number;
  readonly by: "you" | "librarian";
  readonly version: number;
  /** Earlier versions, oldest first. */
  readonly past: readonly Past[];
  readonly sample: boolean;
}
/** A note without its text. */
export type Head = Omit<Note, "body" | "past" | "sources"> & { readonly sources: number };

/** Something to do that filing came across. Nothing starts until the user hands it over. */
export interface Work {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  /** The teammate who fits, or "" when it is the user's own to do. */
  readonly who: string;
  readonly captures: readonly string[];
  readonly at: number;
  readonly state: "open" | "handed" | "done" | "failed";
  /** The task it became. */
  readonly task: { readonly sessionId: string; readonly taskId: string } | null;
  /** The last of its tasks that ended, whichever way. */
  readonly ended?: string;
  readonly sample: boolean;
}
/** Marks the task a piece of work became, with the work's id behind it. */
export const WORK_LABEL = "knowledge-hub:";
export interface Mate {
  readonly id: string;
  readonly name: string;
  readonly description: string;
}
/** What the last filing came to. */
export interface Filed {
  readonly at: number;
  readonly captures: number;
  readonly aside: number;
  readonly notes: readonly { readonly id: string; readonly title: string; readonly fresh: boolean }[];
  readonly work: number;
  /** What went wrong, in words, or "". */
  readonly trouble: string;
}
export const HOW_OFTEN = ["off", "hourly", "daily"] as const;
export type HowOften = (typeof HOW_OFTEN)[number];
export interface Desk {
  readonly auto: HowOften;
  /** Whose turn it is to file, by when that began. */
  readonly filing: number | null;
  /** When the schedule last filed. */
  readonly ran: number;
  readonly last: Filed | null;
  readonly work: readonly Work[];
  /** Who was on the team when the page last looked, so that filing can suggest who fits. */
  readonly team: readonly Mate[];
}
export const EMPTY_DESK: Desk = { auto: "off", filing: null, ran: 0, last: null, work: [], team: [] };

/** A refusal in words for the user. */
export class Refused extends Error {}

/** A filing that said nothing for this long, in milliseconds, was cut off. */
const CUT_OFF = 10 * 60_000;
export const isFiling = (desk: Desk, now: number): boolean => desk.filing !== null && now - desk.filing < CUT_OFF;
const HOUR = 60 * 60_000;
/** Whether the schedule, which looks every hour, should file now. The few minutes are for a check that comes early. */
export const isDue = (desk: Desk, now: number): boolean => desk.auto !== "off" && now - desk.ran > (desk.auto === "hourly" ? HOUR : 24 * HOUR) - 5 * 60_000;

/** One line of `text`, at most `most` characters, cut at a word. */
export function oneLine(text: string, most: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line.length <= most) return line;
  return `${line.slice(0, most - 1).replace(/\s\S*$/, "")}…`;
}
export const tagsOf = (given: readonly string[]): string[] => [...new Set(given.map((tag) => oneLine(tag.replace(/^#/, "").toLowerCase(), LONGEST.tag)).filter((tag) => tag !== ""))].slice(0, LONGEST.tags);
export const isType = (type: string): type is Type => (TYPES as readonly string[]).includes(type);
export const sameTitle = (a: string, b: string): boolean => plainWords(a) === plainWords(b);
const plainWords = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const headOf = ({ body: _body, past: _past, sources, ...head }: Note): Head => ({ ...head, sources: sources.length });

/** `note` with `next` over it, and what it said until now kept as an earlier version. */
export function revised(note: Note, next: Partial<Pick<Note, "title" | "type" | "about" | "tags" | "body" | "links" | "sources">>, by: Note["by"], now: number): Note {
  const says = { ...note, ...next };
  // Only its words make a version: a new link or source has nothing to go back to.
  if (says.title === note.title && says.body === note.body) return { ...says, changed: now };
  const past = [...note.past, { version: note.version, title: note.title, body: note.body, at: note.changed, by: note.by }].slice(-MOST.past);
  return { ...says, by, version: note.version + 1, changed: now, past };
}

/** The least of a note's own words a rewrite may leave, before it counts as losing some. */
const KEPT = 0.7;
/**
 * The text of a note after filing: what the Librarian wrote, unless that drops much of what the note
 * said. Then the note stays as it was, with the new captures under it word for word.
 */
export function merged(before: string, written: string, captures: readonly Pick<Capture, "text">[], day: string): string {
  if (before.trim() === "") return written.trim();
  const words = new Set(plainWords(before).split(" ").filter((word) => word.length > 3));
  const now = new Set(plainWords(written).split(" "));
  const kept = [...words].filter((word) => now.has(word)).length;
  if (written.trim() !== "" && (words.size === 0 || kept / words.size >= KEPT)) return written.trim();
  return `${before.trimEnd()}\n\n## Added ${day}\n\n${captures.map((one) => `- ${one.text.trim().replace(/\n/g, "\n  ")}`).join("\n")}`;
}

// --- Finding -----------------------------------------------------------------------------------

const COMMON = new Set("a about all also an and any are as at be been but by can did do does for from get had has have how i if in into is it its just me more my no not of on or our out should so some than that the their them then there these they this to up us was we were what when where which who why will with would you your".split(" "));
/** The words of `text` that say something. */
export const wordsOf = (text: string): string[] => [...new Set(plainWords(text).split(" ").filter((word) => word.length > 1 && !COMMON.has(word)))];
/** How well `text` holds `words`, each worth more the fewer things hold it. A word also counts at the start of a longer one. */
function holds(text: string, words: readonly string[], weight: ReadonlyMap<string, number>): number {
  const spaced = ` ${plainWords(text)}`;
  return words.reduce((sum, word) => sum + (spaced.includes(` ${word}`) ? weight.get(word)! : 0), 0);
}
/** Those of `all` that hold any word of `question`, best first. */
function ranked<T>(all: readonly T[], question: string, parts: (one: T) => readonly (readonly [text: string, worth: number])[], at: (one: T) => number): T[] {
  const words = wordsOf(question);
  if (words.length === 0) return [];
  const read = all.map((one) => ({ one, parts: parts(one) }));
  const weight = new Map(words.map((word) => [word, Math.log(1 + all.length / (1 + read.filter((each) => each.parts.some(([text]) => ` ${plainWords(text)}`.includes(` ${word}`))).length)) + 0.1]));
  return read
    .map((each) => ({ one: each.one, score: each.parts.reduce((sum, [text, worth]) => sum + worth * holds(text, words, weight), 0) }))
    .filter((each) => each.score > 0)
    .sort((a, b) => b.score - a.score || at(b.one) - at(a.one))
    .map((each) => each.one);
}
export const findNotes = <T extends Pick<Note, "title" | "about" | "tags" | "changed"> & { readonly body?: string }>(notes: readonly T[], question: string): T[] =>
  ranked(notes, question, (note) => [[note.title, 5], [note.tags.join(" "), 4], [note.about, 3], [note.body ?? "", 1]], (note) => note.changed);
export const findCaptures = (captures: readonly Capture[], question: string): Capture[] =>
  ranked(captures, question, (one) => [[one.text, 2], [one.situation, 1], [one.topic, 1]], (one) => one.at);

// --- Filing ------------------------------------------------------------------------------------

/** What waits, oldest first, as much of it as is read together. */
export function batchOf(captures: readonly Capture[]): Capture[] {
  const batch: Capture[] = [];
  let letters = 0;
  for (const one of captures.filter((each) => each.state === "waiting" && !each.sample).sort((a, b) => a.at - b.at)) {
    letters += one.text.length + one.situation.length;
    if (batch.length > 0 && (batch.length === MOST.batch || letters > MOST.letters)) break;
    batch.push(one);
  }
  return batch;
}
/** The notes a batch may belong in: those that share its words, then the ones changed last. */
export function nearby<T extends Pick<Note, "id" | "title" | "about" | "tags" | "changed">>(notes: readonly T[], batch: readonly Capture[]): T[] {
  const alike = findNotes(notes, batch.map((one) => `${one.text} ${one.topic}`).join(" "));
  const latest = [...notes].sort((a, b) => b.changed - a.changed);
  return [...new Set([...alike.slice(0, MOST.listed - 15), ...latest])].slice(0, MOST.listed);
}

/** What the sorting model answers. Captures, notes and teammates go by the number they were listed under. */
export interface Sorted {
  readonly notes: readonly { readonly note: number; readonly title: string; readonly type: string; readonly about: string; readonly tags: readonly string[]; readonly captures: readonly number[]; readonly related: readonly string[] }[];
  readonly aside: readonly { readonly capture: number; readonly why: string }[];
  readonly work: readonly { readonly title: string; readonly goal: string; readonly who: number; readonly captures: readonly number[] }[];
}
/** One note to write. */
export interface Job {
  readonly note: string;
  readonly fresh: boolean;
  readonly title: string;
  readonly type: Type;
  readonly about: string;
  readonly tags: readonly string[];
  readonly captures: readonly string[];
  readonly related: readonly string[];
}
export interface Plan {
  readonly jobs: readonly Job[];
  readonly aside: readonly { readonly capture: string; readonly why: string }[];
  readonly work: readonly Pick<Work, "title" | "goal" | "who" | "captures">[];
}
/** What a model's sorting comes to once everything it made up is out: numbers that weren't listed, a second note by a name there is, a capture both filed and set aside. */
export function planned(sorted: Sorted, batch: readonly string[], listed: readonly string[], team: readonly string[], heads: readonly Pick<Note, "id" | "title" | "type" | "about" | "tags">[], newId: () => string): Plan {
  const capturesOf = (numbers: readonly number[]) => [...new Set(numbers.flatMap((n) => batch[n - 1] ?? []))];
  const jobs = new Map<string, Job>();
  for (const one of sorted.notes) {
    const captures = capturesOf(one.captures);
    const title = oneLine(one.title, LONGEST.title);
    const known = heads.find((head) => head.id === listed[one.note - 1]) ?? heads.find((head) => title !== "" && sameTitle(head.title, title));
    if (captures.length === 0 || (known === undefined && title === "")) continue;
    const twin = known === undefined ? [...jobs.values()].find((job) => sameTitle(job.title, title)) : jobs.get(known.id);
    const id = known?.id ?? twin?.note ?? newId();
    if (twin === undefined && jobs.size === MOST.jobs) continue;
    jobs.set(id, {
      note: id,
      fresh: known === undefined,
      title: known?.title ?? twin?.title ?? title,
      type: known?.type ?? twin?.type ?? (isType(one.type) ? one.type : "topic"),
      about: oneLine(one.about, LONGEST.about) || (known?.about ?? ""),
      tags: tagsOf([...(known?.tags ?? []), ...(twin?.tags ?? []), ...one.tags]),
      captures: [...new Set([...(twin?.captures ?? []), ...captures])],
      related: [...new Set([...(twin?.related ?? []), ...one.related])],
    });
  }
  const names = [...heads, ...[...jobs.values()].map((job) => ({ id: job.note, title: job.title }))];
  const linked = [...jobs.values()].map((job) => ({ ...job, related: [...new Set(job.related.flatMap((title) => names.find((one) => sameTitle(one.title, title))?.id ?? []))].filter((id) => id !== job.note) }));
  const placed = new Set(linked.flatMap((job) => job.captures));
  const work = sorted.work.flatMap((one) => {
    const captures = capturesOf(one.captures);
    const title = oneLine(one.title, LONGEST.title);
    return captures.length === 0 || title === "" ? [] : [{ title, goal: one.goal.trim().slice(0, LONGEST.goal) || title, who: team[one.who - 1] ?? "", captures }];
  });
  // What is only something to do needs no note: it is kept as work.
  for (const { captures } of work) for (const id of captures) if (!placed.has(id)) placed.add(id);
  const aside = sorted.aside.flatMap(({ capture, why }) => (batch[capture - 1] === undefined || placed.has(batch[capture - 1]!) ? [] : [{ capture: batch[capture - 1]!, why: oneLine(why, 200) }]));
  return { jobs: linked, aside, work };
}

/** `now` with new work in it. The oldest that is done makes room; what isn't done never does. @throws {Refused} */
export function withWork(now: readonly Work[], more: readonly Work[]): Work[] {
  const known = now.filter((one) => one.state !== "done");
  const fresh = more.filter((one) => !known.some((each) => sameTitle(each.title, one.title)));
  const all = [...now, ...fresh];
  if (known.length + fresh.length > MOST.work) throw new Refused(`The hub holds ${MOST.work} things to do. Finish or remove some first.`);
  const over = all.filter((one) => one.state === "done").map((one) => one.id).slice(0, Math.max(0, all.length - MOST.work));
  return all.filter((one) => !over.includes(one.id));
}

// --- Words -------------------------------------------------------------------------------------

/** Text from outside with the brackets that could end the block it is quoted in made harmless. */
export const inert = (text: string): string => text.replace(/<(?=\/?[a-z])/gi, "‹");
export const many = (count: number, one: string, more = `${one}s`): string => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
export const dayOf = (at: number): string => {
  const day = new Date(at);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};
/** What a filing came to, in one sentence. */
export function inShort({ captures, aside, notes, work }: Filed): string {
  const fresh = notes.filter((one) => one.fresh).length;
  const parts = [fresh > 0 ? many(fresh, "new note") : "", notes.length > fresh ? `${many(notes.length - fresh, "note")} updated` : "", work > 0 ? `${work} to do` : "", aside > 0 ? `${aside} set aside` : ""].filter((part) => part !== "");
  return `Filed ${many(captures, "capture")}${parts.length === 0 ? "." : `: ${parts.join(", ")}.`}`;
}

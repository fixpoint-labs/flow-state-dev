/**
 * Comments on a document's words, and the version that answers them: pure rules, one copy for the
 * screens and the server.
 *
 * The one promise: a version that answers comments is the one before it plus marked changes. What
 * isn't marked is the same text, letter for letter, and undoing every mark gives the old text back.
 */
import { shared } from "./compare";
import { linesOf, parse, plain } from "./markdown";
import { oneLine, partCalled, Refused, type Place } from "./rules";

export type Outcome = "changed" | "unchanged" | "needs_info";
export interface Comment {
  readonly id: string;
  /** The version it stands on, by its content's key: the one it was written on, then the one that answers it. */
  readonly on: string;
  /** The words it is about, as they are read. Empty for the whole document. */
  readonly quote: string;
  readonly place?: Place;
  readonly text: string;
  /** `sent` counts only while Maker works on it. After that, one without an answer goes again. */
  readonly state: "draft" | "sent" | "answered";
  readonly outcome?: Outcome;
  /** What Maker says about it. */
  readonly note?: string;
}
/** One change in a version: where it starts, what stood there, what stands there now, and the comments it is for. None: nobody asked for it. */
export interface Mark {
  readonly at: number;
  readonly before: string;
  readonly after: string;
  readonly comments: readonly string[];
}
export interface Talk {
  readonly comments: readonly Comment[];
  /** The changes of each version that answers comments, by its content's key. */
  readonly rounds: readonly { readonly version: string; readonly marks: readonly Mark[] }[];
}
export const NO_TALK: Talk = { comments: [], rounds: [] };
/** Unanswered comments on one document, which go to Maker at once, and lengths in characters. */
export const MOST = { comments: 40, comment: 2_000, quote: 1_000, note: 400 } as const;

const waits = (one: Comment) => one.state !== "answered";
export const marksOf = (talk: Talk, version: string): readonly Mark[] => talk.rounds.find((one) => one.version === version)?.marks ?? [];

/** Write a comment, or put other words in one that wasn't answered yet. */
export function write(talk: Talk, one: Pick<Comment, "id" | "on" | "quote" | "place" | "text">): Talk {
  const text = one.text.trim();
  if (text === "") throw new Refused("Say what should be different.");
  const old = talk.comments.find((other) => other.id === one.id);
  if (old !== undefined) return { ...talk, comments: talk.comments.map((other) => (other === old && waits(old) ? { ...old, text } : other)) };
  if (talk.comments.filter(waits).length >= MOST.comments) throw new Refused(`There are ${MOST.comments} comments waiting. Send those first.`);
  return { ...talk, comments: [...talk.comments, { ...one, quote: oneLine(one.quote, MOST.quote), text, state: "draft" }] };
}
export const drop = (talk: Talk, id: string): Talk => ({ ...talk, comments: talk.comments.filter((one) => one.id !== id) });

/** Mark `ids` as sent. Any other that never got an answer is a draft again, so their order numbers only these. */
export function send(talk: Talk, ids: readonly string[]): Talk {
  const next = talk.comments.map((one): Comment => (waits(one) ? { ...one, state: ids.includes(one.id) ? "sent" : "draft" } : one));
  if (!next.some((one) => one.state === "sent")) throw new Refused("There is no comment to send.");
  return { ...talk, comments: next };
}
export const sentOf = (talk: Talk): readonly Comment[] => talk.comments.filter((one) => one.state === "sent");

/**
 * What Maker is told. The first line points at each comment's words, and only the user's own words
 * stand under it: another plugin may take those as said by the user, which a quote isn't.
 */
export const requestFor = (artifact: string, newest: number, comments: readonly Comment[]): string =>
  `Change artifact ${artifact}, starting from its newest version, ${newest}. Below are the user's ${comments.length === 1 ? "comment" : `${comments.length} comments`}. Answer with one call of answerComments. ${comments.map((one, at) => `${at + 1}: ${one.quote === "" ? "On the whole document" : partCalled(one.quote, one.place)}.`).join(" ")}\n\n${comments.map((one, at) => `${at + 1}. ${one.text}`).join("\n\n")}`;

// --- The version that answers -------------------------------------------------------------------

const SHORT = /(?:^|[\s(])(?:e\.g|i\.e|etc|vs|cf|approx|no|mr|mrs|ms|dr|st|inc|ltd|co|\p{L}|\d+)\.$/iu;
/** `text` in sentences and lines, each with the space after it. Joined, they are `text`. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let held = "";
  for (const [piece] of text.matchAll(/[^\n]*?(?:[.!?…]+["'”’)\]*_`]*[ \t]+|\n+|$)/g)) {
    if (piece === "") continue;
    held += piece;
    if (!piece.endsWith("\n") && SHORT.test(held.trimEnd())) continue;
    out.push(held);
    held = "";
  }
  return held === "" ? out : [...out, held];
}
/** What turns `before` into `after`, sentence by sentence, with where each piece starts in `after`. */
export function pieces(before: string, after: string): Omit<Mark, "comments">[] {
  const [a, b] = [sentences(before), sentences(after)];
  const out: Omit<Mark, "comments">[] = [];
  let [x, y, at] = [0, 0, 0];
  for (const [i, j] of [...shared(a, b), [a.length, b.length] as [number, number]]) {
    const piece = { at, before: a.slice(x, i).join(""), after: b.slice(y, j).join("") };
    if (piece.before !== piece.after) out.push(piece);
    at += piece.after.length + (b[j]?.length ?? 0);
    [x, y] = [i + 1, j + 1];
  }
  return out;
}

export interface Asked {
  readonly find: string;
  readonly replace: string;
  /** The numbers of the comments it is for. */
  readonly comments: readonly number[];
}
/** `text` with every change made, in order, and each marked. Text that isn't there, is there twice, or was already changed changes nothing. */
export function traced(text: string, changes: readonly Asked[], sent: readonly Comment[]): { text: string; marks: readonly Mark[] } {
  let now = text;
  let made: (Mark & { readonly nth: number })[] = [];
  changes.forEach((change, index) => {
    const nth = index + 1;
    const [find, put] = [change.find, change.replace].map((one) => one.replace(/\r\n?/g, "\n")) as [string, string];
    if (find === "") throw new Refused(`The text to find in change ${nth} is empty.`);
    const at = now.indexOf(find);
    if (at < 0) throw new Refused(`The text to find in change ${nth} isn't in it. Copy it exactly as it stands there, with its spaces and line breaks. Nothing was changed.`);
    if (now.indexOf(find, at + 1) >= 0) throw new Refused(`The text to find in change ${nth} is in it more than once. Take in more of what stands around it, so it fits one place only. Nothing was changed.`);
    const end = at + find.length;
    const met = made.find((one) => one.at < end && one.at + one.after.length > at);
    if (met !== undefined) throw new Refused(`Change ${nth} is on text that change ${met.nth} already changed. Give one change with all of it, and name every comment it is for. Nothing was changed.`);
    const comments = [...new Set(change.comments)].map((one) => {
      const found = sent[one - 1];
      if (found === undefined) throw new Refused(`Change ${nth} names comment ${one}, and there are ${sent.length}.`);
      return found.id;
    });
    now = now.slice(0, at) + put + now.slice(end);
    // Kept in the order they stand in, which their places alone can't tell: where text was taken out, two start at one.
    const later = made.filter((one) => one.at >= end).map((one) => ({ ...one, at: one.at + put.length - find.length }));
    made = [...made.filter((one) => one.at < end), { nth, at, before: find, after: put, comments }, ...later];
  });
  return { text: now, marks: made.flatMap((one) => pieces(one.before, one.after).map((piece) => ({ ...piece, at: one.at + piece.at, comments: one.comments }))) };
}

/** `text` with the marks numbered `out` undone, and the marks that are left. */
export function undone(text: string, marks: readonly Mark[], out: readonly number[]): { text: string; marks: readonly Mark[] } {
  let shift = 0;
  let now = text;
  const left: Mark[] = [];
  marks.forEach((mark, index) => {
    const at = mark.at + shift;
    if (!out.includes(index)) return void left.push({ ...mark, at });
    now = now.slice(0, at) + mark.before + now.slice(at + mark.after.length);
    shift += mark.before.length - mark.after.length;
  });
  return { text: now, marks: left };
}

export interface Given {
  readonly comment: number;
  readonly outcome: Outcome;
  readonly note: string;
}
/** What is wrong with Maker's answers, in words it can act on, or nothing. */
export function wrongAnswers(sent: readonly Comment[], answers: readonly Given[], marks: readonly Mark[]): string | undefined {
  const wrong = sent.flatMap(({ id }, index) => {
    const own = answers.filter((one) => one.comment === index + 1);
    if (own.length !== 1) return [`Comment ${index + 1} has ${own.length === 0 ? "no answer" : "more than one answer"}.`];
    const marked = marks.some((mark) => mark.comments.includes(id));
    if (own[0]!.outcome === "changed" && !marked) return [`Comment ${index + 1} is answered "changed", but no change names it.`];
    if (own[0]!.outcome === "needs_info" && marked) return [`Comment ${index + 1} is answered "needs_info", but a change names it.`];
    return [];
  });
  return wrong.length === 0 ? undefined : wrong.join(" ");
}
/** The answers, kept with version `on`. */
export function answered(talk: Talk, on: string, answers: readonly Given[], marks: readonly Mark[]): Talk {
  const sent = sentOf(talk);
  const comments = talk.comments.map((one): Comment => {
    const given = answers.find((answer) => sent[answer.comment - 1] === one);
    return given === undefined ? one : { ...one, on, state: "answered", outcome: given.outcome, note: oneLine(given.note, MOST.note) };
  });
  // Answers alone leave the version as it is, and the marks it has.
  return marks.length === 0 ? { ...talk, comments } : { comments, rounds: [...talk.rounds.filter((one) => one.version !== on), { version: on, marks }] };
}
/** What stands on version `from`, once version `to` is the same with some changes undone. */
export const carried = (talk: Talk, from: string, to: string, marks: readonly Mark[]): Talk => ({
  comments: talk.comments.map((one) => (one.on === from ? { ...one, on: to } : one)),
  rounds: [...talk.rounds.filter((one) => one.version !== from), { version: to, marks }],
});
/** Only what stands on a version that is still kept. One that waits for an answer stays, whatever became of its version. */
export const keptOf = (talk: Talk, versions: readonly string[]): Talk => ({
  comments: talk.comments.filter((one) => waits(one) || versions.includes(one.on)),
  rounds: talk.rounds.filter((one) => versions.includes(one.version)),
});

// --- Where they stand in the document as it is drawn ----------------------------------------------

const even = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
/** What a stretch of Markdown says, on one line. It may start or end inside bold words or a table, whose signs are left out too. */
export const says = (markdown: string): string => (linesOf(parse(markdown)).map((line) => line.text).filter((text) => text.trim() !== "").join(" ") || plain(markdown).trim()).replace(/\*\*|__|~~|`/g, "").replace(/^\s*\|\s*|\s*\|\s*$/g, "").replace(/\s*\|\s*/g, " · ");
/** Whether `mark` is on the words `quote`, and not elsewhere in the document. */
export function isOn(mark: Mark, quote: string): boolean {
  const [words, about] = [even(says(mark.before || mark.after)), even(quote)];
  if (words === "" || about === "") return false;
  const some = about.split(" ");
  return words.includes(about) || about.includes(words) || (some.length > 4 && (words.includes(some.slice(0, 4).join(" ")) || words.includes(some.slice(-4).join(" "))));
}
/** The part of `after` that isn't in `before`: whole words, so a mark is on what is new. */
export function fresh({ before, after }: Mark): string {
  const [a, b] = [before.split(/(\s+)/), after.split(/(\s+)/)];
  let start = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  return b.slice(start, b.length - end).join("").trim();
}

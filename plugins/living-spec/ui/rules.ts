/**
 * The rules of the spec: what it holds, what each edit does, and why a line has its color.
 *
 * Pure, and shared: the screen applies an edit here before the server answers, and the server
 * (`kit/`) applies the same edit here to the stored spec. It lives in `ui/` because a screen
 * can't import from `kit/`. No color is ever stored: {@link judge} works it out.
 */

/** One look at whether a line is true, and the exact words it was about. */
export interface Check {
  readonly id: string;
  /** `unsure`: somebody looked and couldn't tell. It never takes a proof away. */
  readonly says: "yes" | "no" | "unsure";
  /** "You" or a teammate's name. */
  readonly by: string;
  readonly at: number;
  /** What was seen, in a sentence. */
  readonly note: string;
  /** The file in the project that shows it, and the text in it that does. Both empty for the user's own word. */
  readonly path: string;
  readonly quote: string;
  /** The line's words then, and those of the lines it leaned on, by id. */
  readonly words: string;
  readonly leaned: Readonly<Record<string, string>>;
  /** A "no" said while the text of the last proof was missing. When that text returns, the proof stands again. */
  readonly whileGone: boolean;
}
/** The task a line waits for: one that changes the project for it, or one it is checked after. */
export interface Job {
  readonly task: string;
  readonly part: "change" | "check";
  /** The line's words when the task was started. */
  readonly words: string;
  readonly at: number;
  /** Somebody's window had Spec Checker look once the task was done, so no other window asks again. */
  readonly asked: boolean;
}
export interface Line {
  readonly id: string;
  /** Starts with `#` for a heading, which nothing proves. */
  readonly text: string;
  /** The lines this one is only true together with. */
  readonly leans: readonly string[];
  /** Newest first. */
  readonly checks: readonly Check[];
  readonly job: Job | null;
}
export interface Spec {
  /** Empty until a spec is started. */
  readonly title: string;
  readonly lines: readonly Line[];
  /** Lines lately removed, and the line each came after, so a removal can be undone. */
  readonly removed: readonly { readonly line: Line; readonly after: string }[];
  /** Goes up by one with every change, so a late read is told from a newer one. */
  readonly version: number;
}
/** What the project's files say now about each check that names one, by the check's id. */
export interface Seen {
  readonly checks: Readonly<Record<string, { readonly holds: boolean; readonly missing?: "file" | "text"; readonly changed?: number; /** The file is there and can’t be read now, so it says nothing either way. */ readonly unread?: boolean }>>;
  /** Why the project can't be read at all, when it can't. */
  readonly unreadable?: string;
}

export const MOST = { lines: 30, checks: 8, leans: 6, removed: 5 } as const;
export const LONGEST = { title: 80, line: 240, note: 200, path: 200, quote: 300 } as const;
/** How soon after a yes the same checker's no corrects it: within the same look, before anybody changed the project. */
const TAKEN_BACK = 60_000;
export const NO_SPEC: Spec = { title: "", lines: [], removed: [], version: 0 };
export const NOTHING_SEEN: Seen = { checks: {} };

export type Edit =
  | { readonly do: "start"; readonly title: string; readonly lines: readonly { readonly id: string; readonly text: string }[] }
  | { readonly do: "clear" }
  | { readonly do: "retitle"; readonly title: string; readonly from: string }
  /** `after`: the line it follows, at the end by default. */
  | { readonly do: "add"; readonly id: string; readonly text: string; readonly after?: string }
  /** `from`: the words that were on screen, so two windows never write over each other unseen. */
  | { readonly do: "reword"; readonly id: string; readonly text: string; readonly from: string }
  | { readonly do: "remove"; readonly id: string }
  | { readonly do: "restore"; readonly id: string }
  | { readonly do: "lean"; readonly id: string; readonly on: string; readonly is: boolean }
  /** `stamp`: what {@link stampOf} said of the line when it was read. */
  | { readonly do: "check"; readonly id: string; readonly stamp: string; readonly says: Check["says"]; readonly note: string; readonly path: string; readonly quote: string; readonly leans?: readonly string[] }
  /** `words`: the line's words as the task was given them. */
  | { readonly do: "job"; readonly id: string; readonly part: Job["part"]; readonly task: string; readonly words: string }
  /** Take it on to have the lines of this finished task checked. Refused to everybody but the first. */
  | { readonly do: "asked"; readonly task: string };

/** Who makes an edit, when, and what the files say meanwhile. */
export interface Maker {
  readonly by: string;
  readonly at: number;
  readonly seen: Seen;
}

/** An edit the spec refuses, in words for whoever made it. */
export class Refused extends Error {}

/** A short new id. `randomUUID` is missing on a page served over plain HTTP. */
export const freshId = (prefix: string): string => prefix + Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");

const oneLine = (text: string) => text.trim().replace(/\s+/g, " ");
const words = (text: string, most: number, what: string): string => {
  const said = oneLine(text);
  if (said === "") throw new Refused(`${what} needs a few words.`);
  if (said.length > most) throw new Refused(`${what} is too long. Keep it under ${most} characters.`);
  return said;
};
/** A line's words without characters that don't show, so what the user reads is all that a coder gets. The two joiners stay: emoji and some scripts need them. */
const lineWords = (text: string) => {
  const said = oneLine(text.replace(/(?![\u200c\u200d])\p{Cf}/gu, ""));
  if (said.length > LONGEST.line) throw new Refused(`“${said.slice(0, 40)}…” is too long, with ${said.length} characters. Keep a line under ${LONGEST.line}.`);
  return words(said, LONGEST.line, "A line");
};
/** The words as a proof compares them: spacing, case and a last full stop make no difference. */
const plain = (text: string) => oneLine(text).toLowerCase().replace(/[.\s]+$/, "");
const same = (a: string, b: string | undefined) => b !== undefined && plain(a) === plain(b);

/** What a word or number goes on with. Scripts that put no spaces between words are left out. */
const ON = "(?:(?![\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}])[\\p{L}\\p{N}_])";
const [STARTS, ENDS] = [new RegExp(`^${ON}`, "u"), new RegExp(`${ON}$`, "u")];
const GOES_ON = new RegExp(`^(?:${ON}|[.]\\d|,\\d{3}(?!\\d))`, "u");
const BEGAN = new RegExp(`(?:${ON}|\\d[.])$`, "u");

/** Whether `flat` holds `quote` as it stands: `DAYS = 7` isn't in `DAYS = 70` or `DAYS = 7.5`, nor `10,000` in `10,000,000` or `110,000`. */
export const says = (flat: string, quote: string): boolean => times(flat, quote) > 0;
/** How often `flat` holds `quote` that way. */
export function times(flat: string, quote: string): number {
  let count = 0;
  const [first, last, thousands] = [STARTS.test(quote), ENDS.test(quote), /^\d{3}(?!\d)/.test(quote)];
  for (let at = flat.indexOf(quote); at !== -1; at = flat.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const goesOn = last && GOES_ON.test(flat.slice(end, end + 5));
    const before = flat.slice(Math.max(0, at - 2), at);
    const minus = /^\d/.test(quote) && /(?:^|[^\p{L}\p{N}_)\]])-$/u.test(before);
    const began = first && (minus || BEGAN.test(before) || (thousands && /\d,$/.test(before)));
    if (!goesOn && !began) count += 1;
  }
  return count;
}

export const isHeading = (text: string): boolean => text.startsWith("#");
export const headingText = (text: string): string => text.replace(/^#+\s*/, "");

const lineOf = (spec: Spec, id: string): Line => {
  const line = spec.lines.find((one) => one.id === id);
  if (line === undefined) throw new Refused("That line isn't in the spec any more.");
  return line;
};
const newLine = (id: string, text: string): Line => ({ id, text: lineWords(text), leans: [], checks: [], job: null });

/** Each line's number as the screen shows it. Headings have none. */
export function numbers(spec: Spec): ReadonlyMap<string, number> {
  return new Map(spec.lines.filter((line) => !isHeading(line.text)).map((line, at) => [line.id, at + 1]));
}

/** A short print of a line's words and of what it leans on, for telling later whether they changed since. */
export function stampOf(spec: Spec, line: Line): string {
  const text = [line.text, ...line.leans.map((id) => spec.lines.find((one) => one.id === id)?.text ?? "")].map(plain).join("\n");
  let hash = 5381;
  for (let at = 0; at < text.length; at += 1) hash = ((hash * 33) ^ text.charCodeAt(at)) >>> 0;
  return hash.toString(36);
}

/** Pasted text as lines: bullets, numbers and tick boxes go, headings stay, a long paragraph splits at its sentences. A line said twice counts once. */
export function linesIn(text: string): string[] {
  return text
    .split(/\n+/)
    .map((raw) => oneLine(raw.replace(/^\s*(?:[-*+•]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s*)?/, "")))
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .flatMap((line) => (line.length <= LONGEST.line ? [line] : line.split(/(?<=[.!?])\s+(?=\p{Lu})/u)))
    .filter((line, at, all) => isHeading(line) || all.findIndex((one) => same(one, line)) === at);
}

function changed(spec: Spec, edit: Edit, maker: Maker): Omit<Spec, "version"> {
  if (edit.do === "start") {
    // Another window, or a teammate, may have started one meanwhile.
    if (spec.title !== "") throw new Refused(`There is already a spec, “${spec.title}”. Clear it first.`);
    if (edit.lines.length === 0) throw new Refused("A spec needs at least one line.");
    if (edit.lines.length > MOST.lines) throw new Refused(`That is ${edit.lines.length} lines. A spec holds ${MOST.lines}.`);
    return { title: words(edit.title, LONGEST.title, "The title"), lines: edit.lines.map((line) => newLine(line.id, line.text)), removed: [] };
  }
  if (edit.do === "clear") return NO_SPEC;
  if (spec.title === "") throw new Refused("There is no spec yet.");
  const swap = (line: Line, next: Partial<Line>) => ({ ...spec, lines: spec.lines.map((one) => (one === line ? { ...line, ...next } : one)) });
  const place = (line: Line, after: string | undefined) => {
    if (spec.lines.length >= MOST.lines) throw new Refused(`A spec holds ${MOST.lines} lines. Remove one first.`);
    const at = after === "" ? 0 : after === undefined ? spec.lines.length : spec.lines.findIndex((one) => one.id === after) + 1 || spec.lines.length;
    return [...spec.lines.slice(0, at), line, ...spec.lines.slice(at)];
  };
  switch (edit.do) {
    case "retitle": {
      const title = words(edit.title, LONGEST.title, "The title");
      if (spec.title !== edit.from && spec.title !== title) throw new Refused(`The title changed meanwhile. It now says “${spec.title}”`);
      return { ...spec, title };
    }
    case "add":
      return spec.lines.some((line) => line.id === edit.id) ? spec : { ...spec, lines: place(newLine(edit.id, edit.text), edit.after) };
    case "reword": {
      const line = lineOf(spec, edit.id);
      const text = lineWords(edit.text);
      if (line.text !== edit.from && line.text !== text) throw new Refused(`That line changed meanwhile. It now says “${line.text}”`);
      return swap(line, { text });
    }
    case "remove": {
      const line = lineOf(spec, edit.id);
      const at = spec.lines.indexOf(line);
      return { ...spec, lines: spec.lines.filter((one) => one !== line), removed: [{ line, after: spec.lines[at - 1]?.id ?? "" }, ...spec.removed].slice(0, MOST.removed) };
    }
    case "restore": {
      const back = spec.removed.find((one) => one.line.id === edit.id);
      if (back === undefined) throw new Refused("That line can't be brought back any more.");
      return { ...spec, lines: place(back.line, back.after), removed: spec.removed.filter((one) => one !== back) };
    }
    case "lean": {
      const line = lineOf(spec, edit.id);
      const on = lineOf(spec, edit.on);
      if (on === line || isHeading(on.text) || isHeading(line.text)) throw new Refused("A line can only lean on another line.");
      if (!edit.is) {
        // A proof that counts today goes on without that line. One that doesn't keeps the words it was made with.
        const without = (check: Check) => (fits(spec, line, check) ? { ...check, leaned: Object.fromEntries(Object.entries(check.leaned).filter(([id]) => id !== on.id)) } : check);
        return swap(line, { leans: line.leans.filter((id) => id !== on.id), checks: line.checks.map(without) });
      }
      if (line.leans.includes(on.id)) return spec;
      if (line.leans.length >= MOST.leans) throw new Refused(`A line can lean on ${MOST.leans} others.`);
      // What was found so far counts together with that line's words of today, unless it once counted with other words.
      return swap(line, { leans: [...line.leans, on.id], checks: line.checks.map((check) => ({ ...check, leaned: { [on.id]: on.text, ...check.leaned } })) });
    }
    case "check": {
      const line = lineOf(spec, edit.id);
      if (isHeading(line.text)) throw new Refused("A heading has nothing to prove.");
      if (edit.stamp !== stampOf(spec, line)) throw new Refused(`Line ${numbers(spec).get(line.id)} changed since it was read. Read it again.`);
      const path = edit.path.trim() === "" ? "" : words(edit.path, LONGEST.path, "The file's path");
      const quote = path === "" ? "" : words(edit.quote, LONGEST.quote, "The text in the file");
      const canLean = (id: string) => id !== line.id && spec.lines.some((one) => one.id === id && !isHeading(one.text));
      if (edit.leans?.every(canLean) === false) throw new Refused("A line can only lean on another line of the spec.");
      // A new check no longer leans on a line that was removed.
      const leans = [...new Set([...line.leans.filter(canLean), ...(edit.leans ?? [])])];
      if (leans.length > MOST.leans) throw new Refused(`A line can lean on ${MOST.leans} others.`);
      const fitting = line.checks.filter((one) => one.says !== "unsure" && fits(spec, line, one));
      const [last, proof] = [fitting[0], fitting.find((one) => one.says === "yes")];
      const check: Check = {
        id: freshId("k"),
        says: edit.says,
        by: maker.by,
        at: maker.at,
        note: edit.note.trim() === "" && path !== "" ? "" : words(edit.note, LONGEST.note, "What shows it"),
        path,
        quote,
        words: line.text,
        leaned: Object.fromEntries(leans.map((id) => [id, lineOf(spec, id).text])),
        whileGone: edit.says === "no" && maker.seen.checks[proof?.id ?? ""]?.holds === false && (last === proof || last?.whileGone === true),
      };
      // A yes taken back this soon, with its text still there, was a mistake. The line was never true, so it can't have broken.
      const mistaken = edit.says === "no" && proof !== undefined && last === proof && proof.by === maker.by && maker.at - proof.at < TAKEN_BACK && maker.seen.checks[proof.id]?.holds !== false;
      // The newest of each kind for each wording, so changing the words back finds their proof.
      const kept = line.checks.filter((one) => !(mistaken && one === proof) && !(one.says === check.says && same(one.words, check.words) && sameLeaned(one.leaned, check.leaned)));
      return swap(line, { leans, checks: [check, ...kept].slice(0, MOST.checks) });
    }
    case "job": {
      const line = lineOf(spec, edit.id);
      return swap(line, { job: { task: edit.task, part: edit.part, words: lineWords(edit.words), at: maker.at, asked: false } });
    }
    case "asked": {
      const its = (line: Line) => line.job?.task === edit.task && !line.job.asked;
      if (!spec.lines.some(its)) throw new Refused("Another window has already asked for that check.");
      return { ...spec, lines: spec.lines.map((line) => (its(line) ? { ...line, job: { ...line.job!, asked: true } } : line)) };
    }
  }
}
const sameLeaned = (a: Check["leaned"], b: Check["leaned"]) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([id, text]) => same(text, b[id]));

/** The spec after `edits`, all of them or none. Throws {@link Refused}. */
export function apply(spec: Spec, edits: readonly Edit[], maker: Maker): Spec {
  let next = spec;
  for (const edit of edits) next = { ...changed(next, edit, maker), version: spec.version + 1 };
  return next;
}

/** The lines a check stands on: those it was made with, and those its line leans on now. */
const under = (line: Line, check: Check) => [...new Set([...line.leans, ...Object.keys(check.leaned)])];
/** Whether `check` was about today's words, of the line and of each line under it. */
function fits(spec: Spec, line: Line, check: Check): boolean {
  return same(check.words, line.text) && under(line, check).every((id) => same(check.leaned[id] ?? "", spec.lines.find((one) => one.id === id)?.text));
}

/** `proven`: by the project's own files. `yours`: on the user's word. `broken`: it was proven, and isn't since. `untrue`: somebody looked and it isn't true. `open`: nobody knows today. */
export type State = "proven" | "yours" | "broken" | "untrue" | "open";
export type Why = "file" | "word" | "gone" | "contradicted" | "unchecked" | "reworded" | "leaned" | "rests" | "denied" | "unsure" | "doubtful" | "unreadable";
export interface Verdict {
  readonly state: State;
  readonly why: Why;
  /** The check that decides it, or the last proof it lost. */
  readonly check: Check | null;
  /** The line to blame, for `leaned` and `rests`. Null when that line was removed. */
  readonly blame: string | null;
}
const holds = (seen: Seen, check: Check) => check.path === "" || seen.checks[check.id]?.holds !== false;

function alone(spec: Spec, seen: Seen, line: Line): Verdict {
  const fitting = line.checks.filter((check) => fits(spec, line, check));
  const proofs = fitting.filter((check) => check.says === "yes");
  const said = fitting.find((check) => check.says !== "unsure");
  // A "no" said only because the proof's text was missing gives way once the text is back, unless what it found is still there.
  const newest = said?.whileGone === true && (said.path === "" || !holds(seen, said)) && proofs[0] !== undefined && holds(seen, proofs[0]) ? proofs[0] : said;
  if (newest === undefined) {
    if (fitting[0] !== undefined) return { state: "open", why: "unsure", check: fitting[0], blame: null };
    const lost = line.checks.find((check) => check.says === "yes");
    if (lost === undefined) return { state: "open", why: "unchecked", check: null, blame: null };
    if (!same(lost.words, line.text)) return { state: "open", why: "reworded", check: lost, blame: null };
    const blame = under(line, lost).find((id) => !same(lost.leaned[id] ?? "", spec.lines.find((one) => one.id === id)?.text));
    return { state: "open", why: "leaned", check: lost, blame: spec.lines.some((one) => one.id === blame) ? blame! : null };
  }
  if (newest.path !== "" && (seen.unreadable !== undefined || seen.checks[newest.id]?.unread === true)) return { state: "open", why: "unreadable", check: newest, blame: null };
  if (newest.says === "yes") {
    if (newest.path === "") return { state: "yours", why: "word", check: newest, blame: null };
    return holds(seen, newest) ? { state: "proven", why: "file", check: newest, blame: null } : { state: "broken", why: "gone", check: newest, blame: null };
  }
  if (!holds(seen, newest)) return { state: "open", why: "doubtful", check: newest, blame: null };
  return proofs.length > 0 ? { state: "broken", why: "contradicted", check: newest, blame: null } : { state: "untrue", why: "denied", check: newest, blame: null };
}
/** Whether a line is green, by a file or by the user's word. */
export const stands = (verdict: Verdict | undefined) => verdict?.state === "proven" || verdict?.state === "yours";

/** Every line's color and the reason for it. A line whose own proof is good still rests on the lines it leans on. */
export function judge(spec: Spec, seen: Seen): ReadonlyMap<string, Verdict> {
  const verdicts = new Map(spec.lines.filter((line) => !isHeading(line.text)).map((line) => [line.id, alone(spec, seen, line)]));
  // Until nothing changes, so it follows a chain to its end and two lines that lean on each other don't loop.
  for (let again = true; again; ) {
    again = false;
    for (const line of spec.lines) {
      const now = verdicts.get(line.id);
      const blame = stands(now) ? line.leans.find((id) => verdicts.has(id) && !stands(verdicts.get(id))) : undefined;
      if (blame === undefined) continue;
      verdicts.set(line.id, { state: "open", why: "rests", check: now!.check, blame });
      again = true;
    }
  }
  return verdicts;
}

/** The lines that stood on a proof before and don't after, in the spec's order. */
export function lost(before: ReadonlyMap<string, Verdict>, after: ReadonlyMap<string, Verdict>): string[] {
  return [...after].filter(([id, verdict]) => !stands(verdict) && stands(before.get(id))).map(([id]) => id);
}

export interface Tally {
  readonly all: number;
  readonly proven: number;
  readonly yours: number;
  readonly broken: number;
  readonly untrue: number;
  readonly open: number;
}
export function tally(verdicts: ReadonlyMap<string, Verdict>): Tally {
  const count = (state: State) => [...verdicts.values()].filter((one) => one.state === state).length;
  return { all: verdicts.size, proven: count("proven"), yours: count("yours"), broken: count("broken"), untrue: count("untrue"), open: count("open") };
}

/** How a task stands, as Workstation tells it. */
export type Tasks = Readonly<Record<string, { readonly status: string; readonly error?: string | null; /** The conversation it was started in. */ readonly ownerSessionId?: string; /** What it waits for. */ readonly holds?: readonly { readonly ask: { readonly kind: string; readonly prompt?: string } }[] } | undefined>>;
/** The task that is on a line now, or the one that ended without a proof. A task for other words doesn't count. */
export function jobOf(line: Line, tasks: Tasks): { readonly part: Job["part"]; readonly status: "going" | "waiting" | "merging" | "done" | "failed"; readonly task: string } | null {
  if (line.job === null || !same(line.job.words, line.text)) return null;
  const { status, holds } = tasks[line.job.task] ?? {};
  if (status === undefined || status === "cancelled") return null;
  const merging = status === "waiting" && holds?.some(({ ask }) => ask.kind === "external" && /pull request/i.test(ask.prompt ?? ""));
  return { part: line.job.part, task: line.job.task, status: merging ? "merging" : status === "done" || status === "failed" || status === "waiting" ? status : "going" };
}

/** One piece of work a line needs. */
export interface Offer {
  readonly line: Line;
  readonly part: Job["part"];
  /** The line whose change it follows from. */
  readonly after: string | null;
  /** It was proven once. */
  readonly was: boolean;
  /** The line may be what is wrong, so nobody is sent to change the project for it along with others. */
  readonly alone: boolean;
}
/** What would turn every line green that isn't, leaving out lines a task is on, lines that only wait for another, and lines Spec Checker couldn't tell, which are the user's to try. */
export function offers(spec: Spec, verdicts: ReadonlyMap<string, Verdict>, tasks: Tasks): Offer[] {
  return spec.lines.flatMap((line) => {
    const verdict = verdicts.get(line.id);
    if (verdict === undefined || stands(verdict) || verdict.why === "rests" || verdict.why === "unreadable" || verdict.why === "unsure" || ["going", "waiting", "merging"].includes(jobOf(line, tasks)?.status ?? "")) return [];
    const no = verdict.why === "contradicted" || verdict.why === "denied";
    // After a finished task a look comes first, unless somebody has looked since and it still isn't true.
    const finished = jobOf(line, tasks)?.status === "done" && !(no && verdict.check!.at > line.job!.at);
    // Text that is gone may only have moved, so that is a look first too.
    const part = !finished && (no || verdict.why === "reworded") ? "change" : "check";
    return [{ line, part, after: verdict.why === "leaned" ? verdict.blame : null, was: line.checks.some((check) => check.says === "yes"), alone: part === "change" && verdict.why === "denied" } as const];
  });
}

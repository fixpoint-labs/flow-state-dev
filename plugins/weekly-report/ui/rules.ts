/**
 * What makes a report true: pure rules, shared by the screens and `kit/`. `factsOf` says what happened
 * in a stretch of time, `begin` makes a draft of it, `worded` decides whether a model's words for a fact
 * are kept, and `apply` does what the user does to a report.
 */
import { ended, type History, type Question, short, type State, type Task } from "./history";

const DAY = 86_400_000;
/** Lines for the week, promises for the next one, and characters in a line. */
export const MOST = { lines: 10, promises: 5, facts: 60, held: 50 } as const;
export const LONGEST = { line: 200, words: 700 } as const;
/** How many weeks before this one can still be drafted. */
export const WEEKS_BACK = 2;

export const KINDS = ["done", "failed", "decided", "waiting", "reply"] as const;
export type Kind = (typeof KINDS)[number];
/** Something on record, copied so that a report keeps its evidence whatever becomes of the conversation. */
export interface Fact {
  readonly key: string;
  readonly kind: Kind;
  readonly at: number;
  /** The task's title, the question, or the start of a reply, as recorded. */
  readonly title: string;
  /** What a task answered, why it failed, what the user answered, or a reply's words. */
  readonly words: string;
  /** The teammate's id. */
  readonly who: string | null;
  /** How often the same work was done in this stretch. */
  readonly times: number;
  readonly task: { readonly sessionId: string; readonly taskId: string } | null;
}

export const SECTIONS = ["done", "problems", "decided", "waiting", "notes"] as const;
export type Section = (typeof SECTIONS)[number];
const SECTION_OF: Readonly<Record<Kind, Section>> = { done: "done", failed: "problems", decided: "decided", waiting: "waiting", reply: "notes" };
export const HEADINGS: Readonly<Record<Section | "past" | "next", string>> = {
  past: "What we said last time",
  done: "Done",
  problems: "Problems",
  decided: "Decided",
  waiting: "Waiting on an answer",
  notes: "Worth knowing",
  next: "Next",
};

export interface Line {
  readonly id: string;
  readonly section: Section;
  readonly text: string;
  /** What it rests on. Null: the user wrote it. */
  readonly fact: Fact | null;
  /** The record's own words a model relied on, checked to be in it. */
  readonly quote: string | null;
  /** Those words suggest the work wasn't really done. */
  readonly doubt: boolean;
  readonly edited: boolean;
}
export type Outcome = "done" | "not" | "dropped";
interface Tied {
  readonly id: string;
  readonly text: string;
  /** Its title is kept to know the same work when it is filed again. */
  readonly task: { readonly sessionId: string; readonly taskId: string; readonly title: string } | null;
  /** The week it was first promised. */
  readonly first: string;
}
export type Promised = Tied;
/** A promise of the report before, and what became of it. */
export interface Past extends Tied {
  /** What the user said became of it. Null: what the record says stands, if it says anything. */
  readonly outcome: Outcome | null;
  /** The outcome is the record's, taken when the report was approved. */
  readonly recorded: boolean;
  /** Why it isn't done, in the user's words. Null: the reason on record, if there is one. */
  readonly why: string | null;
  /** Whether it is promised again. Null: yes, as long as it isn't done yet. */
  readonly again: boolean | null;
  /** The task's end, once the report is approved. */
  readonly fact: Fact | null;
}
export interface Report {
  readonly week: string;
  /** `none`: thrown away, and kept so that no older read brings it back. */
  readonly status: "draft" | "approved" | "none";
  readonly from: number;
  /** Up to when it covers: when it was drafted, then when it was approved. */
  readonly until: number;
  readonly lines: readonly Line[];
  readonly past: readonly Past[];
  /** Until approval, without the promises of `past` that are carried over: see `nextOf`. */
  readonly next: readonly Promised[];
  /** Finished work whose own words say it wasn't really done, by its fact's key, with those words. */
  readonly checks: readonly { readonly key: string; readonly quote: string }[];
  /** Whether a model worded it, or it uses the titles as they are. */
  readonly wording: "model" | "titles";
  /** Grows with every change. */
  readonly version: number;
}

/** A change that can't be made, in words for the user. */
export class Refused extends Error {}

// Weeks ---------------------------------------------------------------------------------------

/** The Monday of the week `at` is in, as "2026-12-21", in this place's own time. */
export function weekOf(at: number): string {
  const day = new Date(at);
  day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}
export function startOf(week: string): number {
  const [year, month, day] = week.split("-").map(Number);
  return new Date(year!, month! - 1, day!).getTime();
}
export function shift(week: string, by: number): string {
  const day = new Date(startOf(week));
  day.setDate(day.getDate() + 7 * by);
  return weekOf(day.getTime());
}
export const weeksBetween = (from: string, to: string): number => Math.round((startOf(to) - startOf(from)) / (7 * DAY));

export interface Kept {
  readonly week: string;
  readonly status: Report["status"];
  readonly until: number;
  readonly lines: number;
}
/** Another week's draft: one at a time, or what it promises would be followed up by nobody. */
export const unfinished = (kept: readonly Kept[], week: string): Kept | undefined => kept.find((one) => one.status === "draft" && one.week !== week);
/** The approved report before `week` that it follows up. */
export const before = (kept: readonly Kept[], week: string): Kept | undefined => kept.filter((one) => one.status === "approved" && one.week < week).sort((a, b) => (a.week < b.week ? 1 : -1))[0];
/** What a report on `week` covers: from where the last one stopped, so what ended after its approval isn't lost, to the end of the week or now. */
export function stretchOf(kept: readonly Kept[], week: string, now: number): { from: number; until: number } {
  const start = startOf(week);
  const end = startOf(shift(week, 1)) - 1;
  const last = before(kept, week)?.until;
  // A skipped week is covered too. After a longer gap it is the week alone: a month of leftovers is no weekly report.
  const from = last !== undefined && last <= end && last >= startOf(shift(week, -WEEKS_BACK)) ? last : start;
  return { from, until: Math.max(from, Math.min(now, end)) };
}

// What happened -------------------------------------------------------------------------------

const stateAt = (task: Task, at: number) => task.steps.filter((step) => step.at <= at).at(-1);
/** How `task` last ended, by `at`. A failure stands while it is being tried again: a new try isn't a success. */
function endOf(task: Task, at: number) {
  const step = stateAt(task, at);
  const last = task.steps.filter((one) => one.at <= at && ended(one.state)).at(-1);
  return step === last || last?.state === "failed" ? last : undefined;
}
const plain = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Whether `next` is `task` filed again after it ended at `at`. The title alone won't do: two teammates can each have a "Send report". */
const isRedo = (next: Task, task: Task, at: number) => next.sessionId === task.sessionId && next.steps[0]!.at >= at && plain(next.title) === plain(task.title);
const place = (task: Task) => ({ sessionId: task.sessionId, taskId: task.id });

function factOf(history: History, task: Task, state: State, at: number): Fact {
  const words = state === "failed" ? (history.failures.find((one) => one.task === task.key && one.at === at)?.why ?? "") : (task.result ?? "");
  return { key: `task:${task.id}`, kind: state === "failed" ? "failed" : "done", at, title: task.title, words, who: task.who ?? null, times: 1, task: place(task) };
}

const openAt = (question: Question, at: number) => question.at <= at && (question.end === undefined || question.end.at > at);

/** What is on record after `from`, up to `until`, newest first. */
export function factsOf(history: History, from: number, until: number): readonly Fact[] {
  const byId = new Map(history.tasks.map((task) => [task.key, task]));
  const over = history.tasks.flatMap((task) => {
    const step = endOf(task, until);
    return step !== undefined && (step.state === "done" || step.state === "failed") && step.at > from ? [{ task, state: step.state, at: step.at }] : [];
  });
  const finished = new Set(over.filter((one) => one.state === "done").map((one) => one.task.key));
  /** Part of a task that finished too: that one speaks for it. */
  const isPart = (task: Task) => {
    const seen = new Set<string>();
    for (let up = task.parent; up !== undefined && !seen.has(up); up = byId.get(up)?.parent) {
      if (finished.has(up)) return true;
      seen.add(up);
    }
    return false;
  };
  const facts = new Map<string, Fact>();
  for (const { task, state, at } of over.sort((a, b) => b.at - a.at)) {
    // A part that failed is still told: the whole can finish without it.
    if (state === "done" && isPart(task)) continue;
    // Filed again and finished: the failure is over.
    if (state === "failed" && over.some((one) => one.state === "done" && isRedo(one.task, task, at))) continue;
    // The same work again and again, a routine say, is one line.
    const same = `${state}:${task.who ?? ""}:${plain(task.title)}`;
    const held = facts.get(same);
    facts.set(same, held === undefined ? factOf(history, task, state, at) : { ...held, times: held.times + 1 });
  }
  const decided = history.said
    .filter((one) => one.about !== undefined && one.kind !== "message" && one.kind !== "word" && one.at > from && one.at <= until)
    .map((one): Fact => {
      const task = one.task === undefined ? undefined : byId.get(one.task);
      return { key: `said:${one.key}`, kind: "decided", at: one.at, title: short(one.about!, 300), words: short(one.words, LONGEST.words), who: one.who ?? null, times: 1, task: task === undefined ? null : place(task) };
    });
  const waiting = history.questions
    .filter((one) => openAt(one, until))
    .map((one): Fact => {
      const task = one.task === undefined ? undefined : byId.get(one.task);
      return { key: `ask:${one.key}`, kind: "waiting", at: one.at, title: short(one.prompt, 300), words: task?.title ?? "", who: one.who ?? null, times: 1, task: task === undefined ? null : place(task) };
    });
  return [...facts.values(), ...decided, ...waiting].sort((a, b) => b.at - a.at);
}

/** What has changed about a line's fact since it was written, by `at`. */
export function changedSince(history: History, fact: Fact, at: number): string | undefined {
  if (fact.kind === "waiting") {
    const question = history.questions.find((one) => `ask:${one.key}` === fact.key);
    if (question === undefined || openAt(question, at)) return undefined;
    return question.end?.how === "answered" ? "Answered since this was written." : "Closed since this was written.";
  }
  if (fact.kind !== "done" && fact.kind !== "failed") return undefined;
  const task = history.tasks.find((one) => `task:${one.id}` === fact.key);
  const step = task === undefined ? undefined : stateAt(task, at);
  if (step === undefined || step.state === fact.kind || step.at <= fact.at) return undefined;
  if (step.state === "done") return "Finished since this was written.";
  return step.state === "failed" ? "Failed since this was written." : ended(step.state) ? "Stopped since this was written." : "It is being tried again.";
}

/** Work still open at `at`, newest first: what a promise can be tied to. */
export const openTasks = (history: History, at: number): readonly Task[] =>
  history.tasks.filter((task) => { const step = stateAt(task, at); return step !== undefined && !ended(step.state) && task.parent === undefined; }).sort((a, b) => b.steps[0]!.at - a.steps[0]!.at);

export interface Settled {
  readonly outcome: Outcome | null;
  readonly fact: Fact | null;
  readonly state?: State;
  /** Words of a finished task that say it wasn't really done, so the user is asked. */
  readonly doubt?: string;
}
/** What the record says became of a promise tied to a task. The user can say otherwise. */
export function outcomeOf(history: History | undefined, past: Past, until: number, checks: Report["checks"] = []): Settled {
  if (past.fact !== null) return { outcome: past.outcome, fact: past.fact };
  const own = past.task === null ? undefined : history?.tasks.find((one) => one.id === past.task!.taskId);
  const first = own === undefined ? undefined : stateAt(own, until);
  if (own === undefined || first === undefined) return { outcome: past.outcome, fact: null };
  // Filed again and finished: that one keeps the promise.
  const redone = first.state !== "failed" && first.state !== "stopped" ? undefined : history!.tasks.find((one) => stateAt(one, until)?.state === "done" && isRedo(one, own, first.at));
  const [task, step] = redone === undefined ? [own, first] : [redone, stateAt(redone, until)!];
  const says: Outcome = step.state === "done" ? "done" : step.state === "stopped" ? "dropped" : "not";
  const end = endOf(task, until);
  const fact = end?.state === "done" || end?.state === "failed" ? factOf(history!, task, end.state, end.at) : null;
  const doubt = says === "done" ? checks.find((one) => one.key === fact!.key)?.quote : undefined;
  return { outcome: past.outcome ?? (doubt === undefined ? says : null), fact, state: step.state, ...(doubt === undefined ? {} : { doubt }) };
}
/** Whether `fact` is the end of the task that `one` promised, or of the same work filed again. */
const keeps = (one: Tied, fact: Fact) => one.task !== null && (fact.key === `task:${one.task.taskId}` || (fact.kind === "done" && fact.task?.sessionId === one.task.sessionId && plain(fact.title) === plain(one.task.title)));
/** Why a promise isn't done, for the reader: the user's words, else the reason its task failed. */
export const whyOf = (past: Past, { outcome, fact }: Settled): string => (outcome !== "not" && outcome !== "dropped" ? "" : (past.why ?? (fact?.kind === "failed" ? short(fact.words, 160) : "")));
/** What the report promises for next time: what wasn't done yet, unless the user let it go, then what they added. */
export function nextOf(report: Report, settled: (past: Past) => Settled): { readonly carried: readonly Past[]; readonly all: readonly Promised[] } {
  if (report.status === "approved") return { carried: [], all: report.next };
  const carried = report.past.filter((one) => settled(one).outcome === "not" && one.again !== false);
  return { carried, all: [...carried.map(({ id, text, task, first }) => ({ id, text, task, first })), ...report.next] };
}

// A draft -------------------------------------------------------------------------------------

/** What a model said about one fact. */
export interface Said {
  readonly key: string;
  readonly text: string;
  readonly quote: string;
  readonly doubt: boolean;
  readonly worth: boolean;
}
const flat = (words: string) => words.toLowerCase().replace(/[“”"'‘’*_`#]/g, "").replace(/\s+/g, " ").trim();
const SCALES: Readonly<Record<string, string>> = { "%": "%", percent: "%", k: "thousand", thousand: "thousand", m: "million", million: "million", bn: "billion", billion: "billion" };
/** The numbers in `words`, each with its currency and scale, so that $40 isn't $40k. */
const amounts = (words: string) => [...words.toLowerCase().matchAll(/([$€£¥]\s?)?(\d+(?:[.,:]\d+)*)(?:\s?(%|(?:percent|thousand|million|billion|bn|[km])\b))?/g)].map(([, sign = "", number, scale = ""]) => `${sign.trim()}${number}${SCALES[scale] ?? ""}`);
const counts = (words: string) => words.toLowerCase().match(/\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:twen|thir|for|fif|six|seven|eigh|nine)ty|hundred|thousand|million|billion|half|twice|double|triple)\b/g) ?? [];

/** Whether a model's words name a number or an address the record doesn't have. */
function invents(text: string, fact: Fact): boolean {
  const source = `${fact.title}\n${fact.words}`;
  const known = new Set([...amounts(source), ...counts(source), ...(fact.times > 1 ? [String(fact.times)] : [])]);
  return [...amounts(text), ...counts(text)].some((one) => !known.has(one)) || (text.match(/\b(?:https?:|www\.)\S+/gi) ?? []).some((one) => !source.includes(one));
}

/** What of a model's answer about `fact` holds against the record: nothing without a quote that is in it. A refused text leaves the doubt, which rests on the quote alone. */
export function worded(fact: Fact, said: Said | undefined): { readonly text?: string; readonly quote: string; readonly doubt: boolean } | undefined {
  if (said === undefined) return undefined;
  const text = said.text.replace(/\s+/g, " ").trim().replace(/\.$/, "");
  const quote = said.quote.replace(/\s+/g, " ").trim();
  if (flat(quote) === "" || (!flat(fact.title).includes(flat(quote)) && !flat(fact.words).includes(flat(quote)))) return undefined;
  return { ...(text === "" || text.length > LONGEST.line || invents(text, fact) ? {} : { text }), quote, doubt: said.doubt && fact.kind === "done" };
}

/** A fact in its own recorded words. */
export function titled(fact: Fact): string {
  const title = fact.kind === "decided" ? `${fact.title} ${fact.words}` : fact.title;
  return short(fact.times > 1 ? `${title} (${fact.times} times)` : title, LONGEST.line);
}
export const lineOf = (fact: Fact, said?: Said): Line => ({ id: fact.key, section: SECTION_OF[fact.kind], fact, edited: false, text: titled(fact), quote: null, doubt: false, ...worded(fact, said) });

/** What a draft is made from: all of a usual week, and of a very full one your answers go first. The rest is listed as left out. */
export const forDraft = (facts: readonly Fact[]): readonly Fact[] => {
  const last = (fact: Fact) => (fact.kind === "decided" ? 9 : RANK[fact.kind]);
  return [...facts].sort((a, b) => last(a) - last(b) || b.at - a.at).slice(0, MOST.facts);
};

/** A failure counts unless a model says it is trivial; a yes or an answer counts only when one says it matters. */
const isWorth = (fact: Fact, said: Said | undefined) => fact.kind === "reply" || fact.kind === "waiting" || (said?.worth ?? fact.kind !== "decided");
const RANK: Readonly<Record<Kind, number>> = { reply: 0, waiting: 1, failed: 2, decided: 3, done: 4 };
/** No more of a kind than this until the others had their turn. */
const SHARE: Readonly<Record<Kind, number>> = { reply: 3, waiting: 3, failed: 2, decided: 2, done: 10 };
/** Places kept for finished work, however much else there is. */
const DONE = 4;

/** The facts that make the report, at most ten: what the user kept, what needs someone, then what was done. */
export function pick(facts: readonly Fact[], said: ReadonlyMap<string, Said>): readonly Fact[] {
  const worth = facts.filter((fact) => isWorth(fact, said.get(fact.key))).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
  const taken = new Map<Kind, number>();
  const first = worth.filter((fact) => {
    const n = (taken.get(fact.kind) ?? 0) + 1;
    taken.set(fact.kind, n);
    return n <= SHARE[fact.kind];
  });
  const done = first.filter((fact) => fact.kind === "done");
  const rest = first.filter((fact) => fact.kind !== "done").slice(0, MOST.lines - Math.min(DONE, done.length));
  const chosen = new Set<Fact>();
  for (const fact of [...rest, ...done, ...worth]) if (chosen.size < MOST.lines) chosen.add(fact);
  return facts.filter((fact) => chosen.has(fact));
}

const grown = (report: Report | null, now: number) => Math.max(now, (report?.version ?? 0) + 1);

/** A new draft, following up `last`. */
export function begin(of: { week: string; from: number; until: number; facts: readonly Fact[]; said: readonly Said[] | null; last: Report | null; old: Report | null }, now: number): Report {
  const said = new Map((of.said ?? []).map((one) => [one.key, one]));
  const past = (of.last?.next ?? []).map((one): Past => ({ ...one, outcome: null, recorded: false, why: null, again: null, fact: null }));
  // What was promised is told at the top, not twice.
  const facts = pick(of.facts.filter((fact) => !past.some((one) => keeps(one, fact))), said);
  const checks = of.facts.flatMap((fact) => { const checked = worded(fact, said.get(fact.key)); return checked?.doubt === true ? [{ key: fact.key, quote: checked.quote }] : []; });
  const lines = SECTIONS.flatMap((section) => facts.filter((fact) => SECTION_OF[fact.kind] === section).map((fact) => lineOf(fact, said.get(fact.key))));
  return { week: of.week, status: "draft", from: of.from, until: of.until, lines, past, next: [], checks, wording: of.said === null ? "titles" : "model", version: grown(of.old, now) };
}

/** The facts a draft doesn't tell, failures and what waits first. */
export function leftOut(report: Report, facts: readonly Fact[]): readonly Fact[] {
  const told = new Set(report.lines.map((line) => line.fact?.key));
  return facts.filter((fact) => !told.has(fact.key) && !report.past.some((one) => keeps(one, fact))).sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.at - a.at);
}

// What the user does --------------------------------------------------------------------------

export type Act =
  | { readonly do: "write"; readonly line: string; readonly text: string }
  | { readonly do: "own"; readonly id: string; readonly section: Section; readonly text: string }
  | { readonly do: "bring"; readonly fact: Fact }
  | { readonly do: "remove"; readonly line: string }
  | { readonly do: "restore"; readonly line: Line; readonly at: number }
  | { readonly do: "outcome"; readonly past: string; readonly outcome: Outcome }
  | { readonly do: "why"; readonly past: string; readonly text: string }
  | { readonly do: "again"; readonly past: string; readonly on: boolean }
  | { readonly do: "checked"; readonly line: string }
  | { readonly do: "promise"; readonly id: string; readonly text: string; readonly task: Tied["task"]; readonly first: string }
  | { readonly do: "reword"; readonly promise: string; readonly text: string }
  | { readonly do: "unpromise"; readonly promise: string }
  | { readonly do: "approve"; readonly until: number; readonly settled: readonly { readonly id: string; readonly outcome: Outcome; readonly fact: Fact | null }[] }
  | { readonly do: "reopen" }
  | { readonly do: "discard" };

function written(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (line === "") throw new Refused("A line needs some words.");
  if (line.length > LONGEST.line) throw new Refused(`Keep a line to ${LONGEST.line} characters.`);
  return line;
}
const FULL = `A report holds ${MOST.lines} lines. Remove one first.`;

export function apply(report: Report, act: Act, now: number): Report {
  const next = (more: Partial<Report>): Report => ({ ...report, ...more, version: grown(report, now) });
  // Sent again because its answer was lost.
  if ((act.do === "discard" && report.status === "none") || (act.do === "approve" && report.status === "approved")) return report;
  if (report.status === "none") throw new Refused("This report was thrown away in another window.");
  if (act.do === "reopen") {
    if (report.status === "draft") return report;
    // The record speaks for itself again, and what it carried over goes back to where it came from.
    const own = new Set(report.past.map((one) => one.id));
    return next({ status: "draft", next: report.next.filter((one) => !own.has(one.id)), past: report.past.map((one) => ({ ...one, fact: null, ...(one.recorded ? { outcome: null, recorded: false } : {}) })) });
  }
  if (report.status === "approved") throw new Refused("This report is approved. Reopen it to change it.");
  const line = (id: string) => {
    const found = report.lines.find((one) => one.id === id);
    if (found === undefined) throw new Refused("That line was removed in another window.");
    return found;
  };
  switch (act.do) {
    case "write": {
      line(act.line);
      const text = written(act.text);
      return next({ lines: report.lines.map((one) => (one.id === act.line ? { ...one, text, edited: true } : one)) });
    }
    case "checked":
      line(act.line);
      return next({ lines: report.lines.map((one) => (one.id === act.line ? { ...one, doubt: false } : one)) });
    case "own":
      if (report.lines.some((one) => one.id === act.id)) return report;
      if (report.lines.length >= MOST.lines) throw new Refused(FULL);
      return next({ lines: [...report.lines, { id: act.id, section: act.section, text: written(act.text), fact: null, quote: null, doubt: false, edited: true }] });
    case "bring":
      if (report.lines.some((one) => one.id === act.fact.key)) return report;
      if (report.lines.length >= MOST.lines) throw new Refused(FULL);
      return next({ lines: [...report.lines, { ...lineOf(act.fact), ...report.checks.filter((one) => one.key === act.fact.key).map(({ quote }) => ({ quote, doubt: true }))[0] }] });
    case "remove":
      return next({ lines: report.lines.filter((one) => one.id !== act.line) });
    case "restore":
      if (report.lines.some((one) => one.id === act.line.id)) return report;
      if (report.lines.length >= MOST.lines) throw new Refused(FULL);
      return next({ lines: [...report.lines.slice(0, act.at), act.line, ...report.lines.slice(act.at)] });
    case "outcome":
      return next({ past: report.past.map((one) => (one.id === act.past ? { ...one, outcome: act.outcome } : one)) });
    case "why": {
      const why = act.text.replace(/\s+/g, " ").trim();
      if (why.length > LONGEST.line) throw new Refused(`Keep a reason to ${LONGEST.line} characters.`);
      return next({ past: report.past.map((one) => (one.id === act.past ? { ...one, why } : one)) });
    }
    case "again":
      return next({ past: report.past.map((one) => (one.id === act.past ? { ...one, again: act.on } : one)) });
    case "promise":
      if (report.next.some((one) => one.id === act.id || (act.task !== null && one.task?.taskId === act.task.taskId))) return report;
      if (report.next.length >= MOST.promises) throw new Refused(`Promise ${MOST.promises} things at most. Remove one first.`);
      return next({ next: [...report.next, { id: act.id, text: written(act.text), task: act.task, first: act.first < report.week ? act.first : report.week }] });
    case "reword": {
      const text = written(act.text);
      return next({ next: report.next.map((one) => (one.id === act.promise ? { ...one, text } : one)) });
    }
    case "unpromise":
      return next({ next: report.next.filter((one) => one.id !== act.promise) });
    case "approve": {
      if (report.lines.length + report.past.length + report.next.length === 0) throw new Refused("There is nothing in this report yet.");
      const settled = new Map(act.settled.map((one) => [one.id, one]));
      const past = report.past.map((one) => {
        const said = settled.get(one.id);
        const outcome = one.outcome ?? said?.outcome;
        if (outcome === undefined) throw new Refused(`Say what became of “${short(one.text, 60)}” first.`);
        return { ...one, outcome, recorded: one.outcome === null, fact: said?.fact ?? null };
      });
      const promised = nextOf({ ...report, past }, (one) => one).all;
      if (promised.length > MOST.promises) throw new Refused(`Promise ${MOST.promises} things at most. Take one out of Next first.`);
      return next({ status: "approved", until: Math.max(report.from, Math.min(act.until, now)), past, next: promised });
    }
    case "discard":
      return next({ status: "none", lines: [], past: [], next: [], checks: [] });
  }
}

// Taking it elsewhere -------------------------------------------------------------------------

export const OUTCOMES: Readonly<Record<Outcome, string>> = { done: "Done", not: "Not yet", dropped: "Dropped" };
/** "First promised 3 weeks ago" for a promise made more than once, and nothing for one made last time. */
export function ageOf(promise: Pick<Tied, "first">, week: string): string | undefined {
  const weeks = weeksBetween(promise.first, week);
  return weeks >= 2 ? `First promised ${weeks} weeks ago` : undefined;
}

/** The report's headings and lines, in order, without a word about how it was made. */
export function outline(report: Report, settled: (past: Past) => Settled = (past) => past): readonly { readonly heading: string; readonly items: readonly string[] }[] {
  const past = report.past.map((one) => {
    const now = settled(one);
    const age = now.outcome === "not" ? ageOf(one, report.week) : undefined;
    const why = whyOf(one, now);
    return `${now.outcome === null ? "" : `${OUTCOMES[now.outcome]}: `}${one.text}${age === undefined ? "" : ` (${age.toLowerCase()})`}${why === "" ? "" : `. ${why}`}`;
  });
  return [
    { heading: HEADINGS.past, items: past },
    ...SECTIONS.map((section) => ({ heading: HEADINGS[section], items: report.lines.filter((line) => line.section === section).map((line) => line.text) })),
    { heading: HEADINGS.next, items: nextOf(report, settled).all.map((one) => one.text) },
  ].filter((part) => part.items.length > 0);
}
type Outline = ReturnType<typeof outline>;
export const asMarkdown = (title: string, parts: Outline): string => [`# ${title}`, ...parts.map((part) => `## ${part.heading}\n\n${part.items.map((item) => `- ${item.replace(/</g, "\\<")}`).join("\n")}`)].join("\n\n") + "\n";
const escaped = (words: string) => words.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export const asHtml = (title: string, parts: Outline): string => `<h2>${escaped(title)}</h2>${parts.map((part) => `<h3>${escaped(part.heading)}</h3><ul>${part.items.map((item) => `<li>${escaped(item)}</li>`).join("")}</ul>`).join("")}`;

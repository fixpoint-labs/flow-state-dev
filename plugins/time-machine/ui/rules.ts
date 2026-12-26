/**
 * How the past is put together: pure rules. `recordsOf` keeps what one conversation
 * recorded, `historyOf` joins every conversation, and `momentAt` says how things stood at a time.
 *
 * Every state is dated by the task's own times, never by the time of the item it came in: an item
 * that changes again in the same turn keeps its first time and its last state.
 */
import type { Link } from "../kit/links";

export type State = "queued" | "working" | "waiting" | "done" | "failed" | "stopped";
export const ended = (state: State): boolean => state === "done" || state === "failed" || state === "stopped";

/** Something said that work went by: the user's answer, yes or no, words sent into a task or message, or a teammate's answer to a question for the user. */
export interface Said {
  readonly key: string;
  readonly at: number;
  readonly kind: "answer" | "yes" | "no" | "passed" | "word" | "message";
  readonly words: string;
  /** What was asked, for an answer, a yes or a no. */
  readonly about?: string;
  /** Who it was said to. */
  readonly who?: string;
  /** The teammate who answered. Absent when the user said it. */
  readonly by?: string;
  readonly task?: string;
}
/** Whether it settled something. Words sent into a task and messages may only be a thank-you, so they don't count. */
export const isDecision = ({ kind }: Said): boolean => kind !== "message" && kind !== "word";
export interface Question {
  readonly key: string;
  readonly at: number;
  /** Who asked: the teammate at work, or the one who filed the task with the question. */
  readonly who?: string;
  readonly prompt: string;
  readonly task?: string;
  /** Absent while open. `loose`: closed by then, and when or by whom wasn't read. */
  readonly end?: { readonly at: number; readonly how: "answered" | "passed" | "closed"; readonly by?: string; readonly said?: string; readonly loose?: true };
}
/** How a task was stopped: by the user, by a teammate, or because one it waited for ended. */
export interface Cancel {
  readonly at: number;
  readonly by?: "you" | "team" | "other";
  readonly who?: string;
  /** What a No said, the reason on record, or how the one it waited for ended then. */
  readonly why?: string;
  readonly no?: true;
  /** The task it waited for. */
  readonly after?: string;
}
export interface Task {
  readonly key: string;
  readonly id: string;
  readonly sessionId: string;
  readonly title: string;
  readonly who?: string;
  /** Each state and when it began, oldest first. */
  readonly steps: readonly { readonly at: number; readonly state: State }[];
  /** When each try after the first began. */
  readonly tries: readonly { readonly at: number; readonly n: number }[];
  /** When it was last seen waiting. */
  readonly waited?: number;
  /** The task this one is part of. */
  readonly parent?: string;
  /** The message of the user's that started it. */
  readonly origin?: string;
  /** Its title and teammate over time, when either changed, oldest first. */
  readonly was?: readonly { readonly at: number; readonly title: string; readonly who?: string }[];
  readonly cancels?: readonly Cancel[];
}
export interface Failure {
  readonly key: string;
  readonly at: number;
  readonly task: string;
  readonly title: string;
  readonly why?: string;
}
export interface History {
  readonly tasks: readonly Task[];
  readonly questions: readonly Question[];
  readonly said: readonly Said[];
  readonly failures: readonly Failure[];
}
/** Whether there is nothing worth going back to. Messages alone don't count: nothing would show. */
export const isEmpty = (history: History): boolean => history.tasks.length === 0 && history.said.every((one) => one.kind === "message") && history.questions.length === 0;

// What a conversation recorded -----------------------------------------------------------------

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : undefined);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
const time = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined);
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(obj).filter((one) => one !== undefined) : []);

/** A task as it stood at one time. */
interface Snapshot {
  readonly id: string;
  readonly task: Raw;
  /** The turn that may have filed it, and how long after it was made that turn wrote this: 0 for the filing itself. */
  readonly filedIn?: { readonly turn: string; readonly late: number };
  /** When the turn of its own run that recorded this was already at work. */
  readonly worked?: number;
}
export interface Records {
  readonly sessionId: string;
  readonly who?: string;
  /** From the live list, which knows the conversation that filed each task. */
  readonly live?: true;
  readonly snapshots: readonly Snapshot[];
  readonly messages: readonly { readonly id: string; readonly at: number; readonly words: string; readonly turn: string }[];
  readonly stops: readonly { readonly id: string; readonly at: number; readonly prompt: string; readonly task?: string }[];
  readonly resumes: readonly { readonly id: string; readonly at: number; readonly how: string; readonly data: unknown }[];
}

const KEPT = ["title", "goal", "status", "attempts", "assignee", "parent", "holds", "steers", "run", "error", "cancelledVia", "causedBy", "revision", "createdAt", "updatedAt", "startedAt", "completedAt"];
/** Only what the rules read: a stored task carries its whole result. */
const slim = (task: Raw): Raw => Object.fromEntries(KEPT.flatMap((key) => (task[key] == null ? [] : [[key, task[key]]])));

/** How soon after a task was made its first item is written, at most. */
const FILING = 5_000;
const FOR_USER = new Set(["user_approval", "user_input", "human_approval", "human_input"]); // retired-name-refusal: stops an older app stored

/** What the items of one conversation say about the past. `mine`: the user talks here, so its messages are theirs. */
export function recordsOf(sessionId: string, items: readonly unknown[], mine: boolean, who?: string): Records {
  const snapshots: Snapshot[] = [];
  const messages: Records["messages"][number][] = [];
  const stops: Records["stops"][number][] = [];
  const resumes: Records["resumes"][number][] = [];
  for (const raw of items) {
    const item = obj(raw);
    const at = time(item?.ts);
    if (item === undefined) continue;
    if (item.type === "data" && item.dataType === "task-change") {
      const change = obj(item.value);
      const task = obj(change?.task);
      const id = text(change?.taskId);
      if (task === undefined || id === undefined) continue;
      // A later change in the turn that filed it takes the item over, and leaves it the time of the filing.
      const [created, first] = [time(task.createdAt), at];
      const late = change!.kind === "added" ? 0 : mine && created !== undefined && first !== undefined ? 1 + Math.abs(first - created) : Infinity;
      // In the task's own run, the item keeps the time of the turn's first step: it was at work by then.
      const own = obj(task.run)?.sessionId === sessionId && at !== undefined;
      snapshots.push({ id, task: slim(task), ...(own ? { worked: at } : {}), ...(late < FILING && typeof item.requestId === "string" ? { filedIn: { turn: item.requestId, late } } : {}) });
    } else if (item.type === "message" && item.role === "user" && mine && at !== undefined) {
      // A line from a teammate names it and is hidden from the conversation. One with more than words was delivered by the app.
      if (item.agentName !== undefined || obj(item.itemVisibility)?.client === false || item.metadata !== undefined || item.taskId !== undefined) continue;
      const words = list(item.content).flatMap((part) => text(part.text) ?? []).join("\n");
      if (words !== "") messages.push({ id: String(item.id), at, words, turn: String(item.requestId) });
    } else if (item.type === "suspension" && at !== undefined && (item.kind !== undefined || FOR_USER.has(String(item.reason)))) {
      stops.push({ id: String(item.suspensionId), at, prompt: text(item.title) ?? text(item.message) ?? "Something", ...(text(item.taskId) === undefined ? {} : { task: text(item.taskId) }) });
    } else if (item.type === "suspension_resume") {
      const when = time(item.resolvedAt) ?? at;
      if (when !== undefined) resumes.push({ id: String(item.suspensionId), at: when, how: String(item.resolution), data: item.resumeData });
    }
  }
  return { sessionId, ...(who === undefined ? {} : { who }), snapshots, messages, stops, resumes };
}

/** A task of the live list, as one more record of how it stands. */
export const recordOfRow = (row: Raw): Records => ({ sessionId: String(row.ownerSessionId), live: true, snapshots: [{ id: String(row.id), task: slim(row) }], messages: [], stops: [], resumes: [] });

/** The requests open now that a conversation holds itself, from the live list: one can wait in a conversation too old to be read. */
export const recordsOfOpen = (items: readonly Raw[]): readonly Records[] =>
  items.flatMap((item) => {
    const task = text(obj(item.task)?.taskId);
    return list(item.holds).flatMap((hold): Records[] => {
      const [source, at, prompt] = [obj(hold.source), time(hold.openedAt), text(obj(hold.ask)?.prompt) ?? text(obj(hold.ask)?.title)];
      if (source?.kind !== "suspension" || at === undefined || prompt === undefined) return [];
      const who = task === undefined ? text(obj(hold.detail)?.workerId) : undefined;
      return [{ sessionId: String(source.sessionId), ...(who === undefined ? {} : { who }), snapshots: [], messages: [], stops: [{ id: String(source.suspensionId), at, prompt, ...(task === undefined ? {} : { task }) }], resumes: [] }];
    });
  });

// Every conversation, joined ------------------------------------------------------------------

const STATES: Readonly<Record<string, State>> = { queued: "queued", running: "working", waiting: "waiting", done: "done", failed: "failed", cancelled: "stopped" };

/** Words in an answer's data: the value itself, or the note beside it. */
function wordsIn(data: unknown): string | undefined {
  if (typeof data === "string") return text(data);
  const found = obj(data);
  if (found === undefined) return undefined;
  for (const key of ["words", "note", "value", "text", "message", "comment", "feedback", "data"]) {
    const words = wordsIn(found[key]);
    if (words !== undefined) return words;
  }
  return undefined;
}

const VERDICTS: Readonly<Record<string, string>> = { accepted: "Accepted", revise: "Changes needed" };
/** What an answer said: its words, and for a review the verdict before them. */
function answerIn(data: unknown): string | undefined {
  const [found, words] = [obj(data), wordsIn(data)];
  const verdict = VERDICTS[String(obj(found?.value)?.verdict ?? found?.verdict)];
  return verdict === undefined ? words : words === undefined ? verdict : `${verdict}: ${words}`;
}

const byTime = <T extends { readonly at: number }>(a: T, b: T) => a.at - b.at;
/** The first line that says something, short enough for a card. */
export function short(words: string, most = 180): string {
  const line = words.replace(/\s+/g, " ").trim();
  return line.length <= most ? line : `${line.slice(0, most - 1).trimEnd()}…`;
}

export function historyOf(records: readonly Records[]): History {
  const said = new Map<string, Said>();
  const questions = new Map<string, Question>();
  const failures = new Map<string, Failure>();
  const resumed = new Map(records.flatMap((one) => one.resumes.map((resume) => [resume.id, resume] as const)));

  /** How a stop for the user ended, and what they said to end it. */
  const answered = (id: string, prompt: string, extra: Pick<Said, "who" | "task">): Question["end"] => {
    const resume = resumed.get(id);
    if (resume === undefined) return undefined;
    const { how, at, data } = resume;
    const note = answerIn(data);
    const refused = how === "rejected" || (obj(data)?.approved === false);
    const kind = refused ? "no" : how === "approved" ? "yes" : how === "submitted" ? "answer" : undefined;
    // Skipped, timed out, cancelled: it ended, and nobody decided it.
    if (kind === undefined) return { at, how: "closed" };
    const key = `stop:${id}`;
    said.set(key, { key, at, kind, words: note ?? (kind === "no" ? "No" : kind === "yes" ? "Yes" : "Done"), about: prompt, ...extra });
    return { at, how: "answered", said: key };
  };

  interface Held {
    sessionId: string;
    readonly id: string;
    readonly snapshots: Raw[];
    readonly worked: Map<Raw, number>;
    origin?: string;
    /** How sure the filing is: the smaller, the surer. */
    late: number;
  }
  const byTask = new Map<string, Held>();
  const talksTo = new Map(records.flatMap((one) => (one.who === undefined ? [] : [[one.sessionId, one.who] as const])));
  for (const one of records) {
    const turns = new Map(one.messages.map((message) => [message.turn, message]));
    for (const { id, at, words } of one.messages) said.set(`message:${id}`, { key: `message:${id}`, at, kind: "message", words, ...(one.who === undefined ? {} : { who: one.who }) });
    for (const { id, task, filedIn, worked } of one.snapshots) {
      const held: Held = byTask.get(id) ?? { sessionId: one.sessionId, id, snapshots: [], worked: new Map(), late: Infinity };
      held.snapshots.push(task);
      if (worked !== undefined) held.worked.set(task, worked);
      // Another turn can change a new task within the same seconds, so the nearest to its making wins, and only a message from before it.
      if (filedIn !== undefined && filedIn.late < held.late) {
        const message = turns.get(filedIn.turn);
        held.late = filedIn.late;
        if (message !== undefined && message.at <= (time(task.createdAt) ?? Infinity)) held.origin = `message:${message.id}`;
        else delete held.origin;
      }
      // The conversation that filed it owns it; a run's own conversation only reports on it.
      if (filedIn !== undefined || one.live === true) held.sessionId = one.sessionId;
      byTask.set(id, held);
    }
  }
  const tasks = [...byTask.values()].flatMap(({ id, snapshots, worked, origin, sessionId }): Task[] => {
    snapshots.sort((a, b) => (time(a.updatedAt) ?? 0) - (time(b.updatedAt) ?? 0) || (time(a.revision) ?? 0) - (time(b.revision) ?? 0));
    const last = snapshots.at(-1)!;
    const created = time(last.createdAt) ?? time(snapshots[0]!.createdAt);
    if (created === undefined) return [];
    const titleOf = (task: Raw) => short(text(task.title) ?? text(task.goal) ?? "A task", 120);
    const who = text(last.assignee);
    const title = titleOf(last);
    // The live list leaves it out.
    const parent = snapshots.map((task) => text(task.parent)).filter((one) => one !== undefined).at(-1);
    /** The teammate who filed it. */
    const filer = talksTo.get(sessionId) ?? text(byTask.get(parent ?? "")?.snapshots.at(-1)?.assignee);
    const whose = (name: string | undefined) => ({ ...(name === undefined ? {} : { who: name }), task: id });
    /** Who asked: a question filed with the task comes from its filer, any other from the teammate at work. */
    const askerOf = (hold: Raw, task: Raw) => (obj(hold.source)?.kind === "task" && hold.midway !== true ? filer : text(task.assignee));
    const was: { at: number; title: string; who?: string }[] = [];
    for (const task of snapshots) {
      const now = { title: titleOf(task), who: text(task.assignee) };
      const before = was.at(-1);
      if (before?.title !== now.title || before.who !== now.who) was.push({ at: time(task.updatedAt) ?? created, title: now.title, ...(now.who === undefined ? {} : { who: now.who }) });
    }

    const points: { at: number; state: State; sure: number }[] = [{ at: created, state: "queued", sure: 0 }];
    const tries = new Map<number, number>();
    for (const task of snapshots) {
      const state = STATES[String(task.status)] ?? "queued";
      const at = (ended(state) ? time(task.completedAt) : undefined) ?? time(task.updatedAt) ?? created;
      const started = time(task.startedAt);
      if (started !== undefined) points.push({ at: started, state: "working", sure: 1 });
      const run = obj(task.run);
      const ran = time(run?.startedAt);
      if (ran !== undefined) points.push({ at: ran, state: "working", sure: 1 });
      const turn = worked.get(task);
      if (turn !== undefined && turn < at) points.push({ at: turn, state: "working", sure: 1 });
      points.push({ at, state, sure: 2 });
      const n = time(task.attempts) ?? 1;
      if (n > 1 && state === "working") tries.set(n, Math.min(tries.get(n) ?? Infinity, ran !== undefined && time(run?.attempt) === n ? ran : at));
      if (state === "failed") {
        const key = `failed:${id}:${at}`;
        const why = text(task.error);
        failures.set(key, { key, at, task: id, title: titleOf(task), ...(why === undefined ? {} : { why: short(why, 240) }) });
      }
    }
    points.sort((a, b) => a.at - b.at || a.sure - b.sure);
    const steps: { at: number; state: State }[] = [];
    for (const { at, state } of points) {
      if (steps.at(-1)?.at === at) steps.pop();
      if (steps.at(-1)?.state !== state) steps.push({ at, state });
    }

    // A No to an approval cancels the task, and its words are kept only as the reason.
    const nos = new Map<string, Said>();
    for (const task of snapshots) {
      const [at, reason] = [time(task.completedAt), text(task.error)];
      if (task.status !== "cancelled" || task.cancelledVia !== "action" || at === undefined || reason === undefined) continue;
      for (const hold of list(task.holds)) {
        const ask = obj(hold.ask);
        const no = `No to "${String(ask?.prompt)}"`;
        if (hold.actor !== "user" || ask?.kind !== "approval" || !reason.startsWith(no) || list(task.steers).some((steer) => steer.answers === hold.id)) continue;
        const key = `no:${String(hold.id)}`;
        nos.set(String(hold.id), { key, at, kind: "no", words: text(reason.slice(no.length).replace(/^:/, "")) ?? "No", about: String(ask.prompt), ...whose(askerOf(hold, task)) });
      }
    }
    for (const no of nos.values()) said.set(no.key, no);
    const cancels = new Map<number, Cancel>();
    for (const task of snapshots) {
      const at = time(task.completedAt) ?? time(task.updatedAt);
      if (task.status !== "cancelled" || at === undefined) continue;
      const no = [...nos.values()].find((one) => one.at === at);
      const [after, reason] = [text(task.causedBy), text(task.error)];
      const by = task.cancelledVia === "action" ? "you" : task.cancelledVia === "tool" ? "team" : after === undefined ? undefined : "other";
      // The live list has fewer of these fields, so it doesn't take the place of a fuller copy.
      if (by === undefined && cancels.has(at)) continue;
      const why = no?.words ?? (after === undefined ? reason : /was cancelled$/.test(reason ?? "") ? "was stopped" : "failed");
      cancels.set(at, { at, ...(by === undefined ? {} : { by }), ...(by === "team" && filer !== undefined ? { who: filer } : {}), ...(why === undefined ? {} : { why: short(why, 240) }), ...(no === undefined ? {} : { no: true as const }), ...(after === undefined ? {} : { after }) });
    }

    const dated = new Set<string>();
    // Questions, from every copy of the task: an answered stop is taken off the later ones.
    for (const [index, task] of snapshots.entries()) {
      const steers = list(task.steers);
      for (const steer of steers) {
        const [key, at, words] = [`steer:${String(steer.id)}`, time(steer.at), text(steer.message)];
        const about = list(task.holds).find((hold) => hold.id === steer.answers);
        // An answer the task's filer gave, on the user's word or its own: the record doesn't tell which.
        const passed = steer.from === "filer" && about !== undefined;
        // The first copy that has it knows who worked on it then.
        if ((steer.from !== "user" && !passed) || at === undefined || words === undefined || said.has(key)) continue;
        const prompt = text(obj(about?.ask)?.prompt);
        const approval = obj(about?.ask)?.kind === "approval";
        const kind = passed ? "passed" : approval ? (/^no\b/i.test(words) ? "no" : "yes") : prompt === undefined ? "word" : "answer";
        said.set(key, { key, at, kind, words, ...(prompt === undefined ? {} : { about: prompt }), ...(passed && filer !== undefined ? { by: filer } : {}), ...whose(about === undefined ? text(task.assignee) : askerOf(about, task)) });
      }
      for (const hold of list(task.holds)) {
        const ask = obj(hold.ask);
        const source = obj(hold.source);
        const [at, prompt] = [time(hold.openedAt), text(ask?.prompt) ?? text(ask?.title)];
        if (hold.actor !== "user" || at === undefined || prompt === undefined) continue;
        const stop = source?.kind === "suspension";
        const key = stop ? `stop:${String(source!.suspensionId)}` : `hold:${String(hold.id)}`;
        const known = questions.get(key);
        const asker = known === undefined ? askerOf(hold, task) : known.who;
        let end = known?.end;
        if (stop) {
          end ??= answered(String(source!.suspensionId), prompt, whose(asker));
          const after = snapshots.slice(index + 1).find((later) => !list(later.holds).some((one) => one.id === hold.id));
          if (end === undefined && after !== undefined) end = { at: time(after.updatedAt) ?? at, how: "closed" };
        } else {
          const steer = steers.find((one) => one.answers === hold.id);
          const when = time(steer?.at);
          const no = nos.get(String(hold.id));
          if (no !== undefined) end = { at: no.at, how: "answered", said: no.key };
          else if (when !== undefined) {
            dated.add(key);
            const how = steer!.from === "user" ? "answered" : steer!.from === "filer" ? "passed" : "closed";
            end = { at: when, how, ...(how === "passed" && filer !== undefined ? { by: filer } : {}), ...(how === "closed" ? {} : { said: `steer:${String(steer!.id)}` }) };
          }
          // The live list says that it was answered, and not when or by whom.
          else if (steer !== undefined && (end === undefined || (end.how === "closed" && !dated.has(key)))) end = { at: time(task.completedAt) ?? time(task.updatedAt) ?? at, how: "closed", loose: true };
        }
        // Ending the task closes every question it had open, also when it is tried again later.
        const over = steps.find((step) => ended(step.state) && step.at >= at);
        if (over !== undefined && (end === undefined || end.loose === true)) end = { at: over.at, how: "closed", ...(end?.loose === true ? { loose: true } : {}) };
        questions.set(key, { key, at, prompt, ...whose(asker), ...(end === undefined ? {} : { end }) });
      }
    }
    const waited = snapshots.filter((task) => task.status === "waiting").reduce((most, task) => Math.max(most, time(task.updatedAt) ?? 0), 0);
    return [{ key: id, id, sessionId, title, steps, tries: [...tries].map(([n, at]) => ({ n, at })).sort(byTime), waited, ...(who === undefined ? {} : { who }), ...(parent === undefined ? {} : { parent }), ...(origin === undefined ? {} : { origin }), ...(was.length < 2 ? {} : { was }), ...(cancels.size === 0 ? {} : { cancels: [...cancels.values()] }) }];
  });

  // A stop in a conversation. One of a task whose later copies no longer hold it names the task itself.
  const byId = new Map(tasks.map((task) => [task.key, task]));
  for (const one of records)
    for (const { id, at, prompt, task: behind } of one.stops) {
      const key = `stop:${id}`;
      if (questions.has(key)) continue;
      const task = byId.get(behind ?? "");
      const who = task?.who ?? one.who;
      const whose = { ...(who === undefined ? {} : { who }), ...(task === undefined ? {} : { task: task.key }) };
      const over = task?.steps.find((step) => ended(step.state) && step.at >= at);
      const end = answered(id, prompt, whose) ?? (over === undefined ? undefined : ({ at: over.at, how: "closed" } as const));
      questions.set(key, { key, at, prompt, ...whose, ...(end === undefined ? {} : { end }) });
    }
  return { tasks: tasks.sort((a, b) => a.steps[0]!.at - b.steps[0]!.at), questions: [...questions.values()].sort(byTime), said: [...said.values()].sort(byTime), failures: [...failures.values()].sort(byTime) };
}

// How it stood at a time ----------------------------------------------------------------------

/** The newest of a list in time order that had happened by `at`. */
export const lastBy = <T extends { readonly at: number }>(of: readonly T[], at: number): T | undefined => of.filter((one) => one.at <= at).at(-1);
export const stateAt = (task: Task, at: number): State | undefined => lastBy(task.steps, at)?.state;
/** Whether work on it had started by `at`. */
export const hasBegun = (task: Task, at: number): boolean => task.steps.some((step) => step.state === "working" && step.at <= at);
/** The task with the title and teammate it had at `at`. */
const asOf = (task: Task, at: number): Task => {
  if (task.was === undefined) return task;
  const { title, who } = lastBy(task.was, at) ?? task.was[0]!;
  const { who: _, ...rest } = task;
  return { ...rest, title, ...(who === undefined ? {} : { who }) };
};
const isOpen = (question: Question, at: number) => question.at <= at && (question.end === undefined || question.end.at > at);

const DAY = 86_400_000;
export const startOfDay = (at: number): number => new Date(at).setHours(0, 0, 0, 0);
export const sameDay = (a: number, b: number): boolean => startOfDay(a) === startOfDay(b);

export interface Work {
  readonly task: Task;
  readonly state: State;
  /** Which try this was, from the second on. */
  readonly n?: number;
  /** It waited on the user. */
  readonly onYou: boolean;
  /** When it got to this state. */
  readonly since: number;
  readonly failure?: Failure;
}
export interface Moment {
  /** What had been decided by then, newest first. */
  readonly decided: readonly Said[];
  readonly open: readonly Question[];
  /** Work under way, work that stood as failed, and what finished or stopped that same day, in order of urgency. */
  readonly work: readonly Work[];
  /** Work that finished or stopped on an earlier day. */
  readonly before: number;
}

const RANK: Readonly<Record<State, number>> = { waiting: 0, failed: 1, working: 2, queued: 3, done: 5, stopped: 6 };
/** A failure of an earlier day still stands, and comes after the work that is moving. */
const rankOf = ({ state, since }: Work, at: number) => (state === "failed" && !sameDay(since, at) ? 4 : RANK[state]);

export function momentAt(history: History, at: number): Moment {
  const open = history.questions.filter((question) => isOpen(question, at));
  const waiting = new Set(open.map((question) => question.task));
  const work: Work[] = [];
  let before = 0;
  for (const task of history.tasks) {
    const step = lastBy(task.steps, at);
    if (step === undefined) continue;
    if ((step.state === "done" || step.state === "stopped") && !sameDay(step.at, at)) {
      before += 1;
      continue;
    }
    // What it waited for was answered since: it no longer waits, even if the board hadn't got to it yet.
    const freed = step.state === "waiting" && !waiting.has(task.key) && history.questions.some((one) => one.task === task.key && one.end !== undefined && one.end.at >= step.at && one.end.at <= at && !((task.waited ?? 0) >= one.end.at));
    const state = freed ? "queued" : step.state;
    const n = lastBy(task.tries, at)?.n;
    const failure = step.state === "failed" ? history.failures.find((one) => one.task === task.key && one.at === step.at) : undefined;
    work.push({ task: asOf(task, at), state, since: step.at, onYou: !ended(step.state) && waiting.has(task.key), ...(n === undefined ? {} : { n }), ...(failure === undefined ? {} : { failure }) });
  }
  return {
    decided: history.said.filter((one) => one.at <= at && isDecision(one)).reverse(),
    open,
    work: work.sort((a, b) => Number(b.onYou) - Number(a.onYou) || rankOf(a, at) - rankOf(b, at) || b.since - a.since),
    before,
  };
}

/** What happened after a time, newest first, and what is open now. */
export interface Since {
  /** Still open now, the longest wait first. */
  readonly open: readonly Question[];
  /** The last failure of each task, and how the task stands now. */
  readonly failed: readonly { readonly failure: Failure; readonly task: Task; readonly state: State }[];
  readonly decided: readonly Said[];
  /** What the user told a teammate at work. */
  readonly told: readonly Said[];
  readonly finished: readonly { readonly task: Task; readonly at: number }[];
  /** Under way now, and not waiting on the user. */
  readonly work: readonly Work[];
  readonly stopped: readonly { readonly task: Task; readonly at: number }[];
}
export function since(history: History, at: number, now: number): Since {
  const today = momentAt(history, now);
  const after = <T extends { readonly at: number }>(of: readonly T[]) => of.filter((one) => one.at > at && one.at <= now).sort((a, b) => b.at - a.at);
  const endedAs = (state: State) =>
    after(
      history.tasks.flatMap((task) => {
        const step = lastBy(task.steps, now);
        return step?.state === state ? [{ task, at: step.at }] : [];
      }),
    );
  const last = new Map(history.failures.map((failure) => [failure.task, failure]));
  return {
    open: today.open,
    failed: after([...last.values()]).flatMap((failure) => {
      const task = history.tasks.find((one) => one.key === failure.task);
      return task === undefined ? [] : [{ failure, task, state: stateAt(task, now) ?? "failed" }];
    }),
    decided: after(today.decided),
    told: after(history.said.filter((one) => one.kind === "word")),
    finished: endedAs("done"),
    work: today.work.filter((one) => !ended(one.state) && !one.onYou),
    stopped: endedAs("stopped"),
  };
}

/** Something a search found, and when it happened. */
export interface Found {
  readonly key: string;
  readonly at: number;
  readonly said?: Said;
  readonly question?: Question;
  readonly task?: Task;
}
/** Everything since `from`, and any older question still open, that holds every word of `query`, a teammate's name included, newest first. An answered question is found as the answer. */
export function find(history: History, query: string, from: number, nameOf: (id: string | undefined) => string | undefined = () => undefined): readonly Found[] {
  const words = query.toLocaleLowerCase().split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return [];
  const has = (...of: readonly (string | undefined)[]) => {
    const all = of.join(" ").toLocaleLowerCase();
    return words.every((word) => all.includes(word));
  };
  const found: Found[] = [
    ...history.said.filter((one) => has(one.words, one.about, nameOf(one.who), nameOf(one.by))).map((said) => ({ key: said.key, at: said.at, said })),
    ...history.questions.filter((one) => one.end?.said === undefined && has(one.prompt, nameOf(one.who))).map((question) => ({ key: question.key, at: question.at, question })),
    ...history.tasks.filter((one) => has(one.title, ...(one.was ?? []).map((then) => then.title), nameOf(one.who), ...history.failures.flatMap((failure) => (failure.task === one.key ? [failure.why] : [])))).map((task) => ({ key: task.key, at: task.steps.at(-1)!.at, task })),
  ];
  const isStillOpen = (one: Found) => one.question !== undefined && one.question.end === undefined;
  return found.filter((one) => one.at >= from || isStillOpen(one)).sort((a, b) => b.at - a.at);
}

/** How something said is tied to a failure, by what is on record. */
export type Tie = "linked" | "answer" | "word" | "above" | "message" | "aboveMessage";
export interface Lead {
  readonly said: Said;
  readonly tie: Tie;
  /** The title of the task it was said in or started, when that is one the failed task was part of. */
  readonly of?: string;
}

interface Index {
  readonly said: ReadonlyMap<string, Said>;
  readonly tasks: ReadonlyMap<string, Task>;
  /** What was said in each task, newest first. */
  readonly saidIn: ReadonlyMap<string, readonly Said[]>;
}
const indexes = new WeakMap<History, Index>();
function indexOf(history: History): Index {
  let index = indexes.get(history);
  if (index === undefined) {
    const saidIn = new Map<string, Said[]>();
    for (const one of [...history.said].reverse()) if (one.task !== undefined) saidIn.set(one.task, [...(saidIn.get(one.task) ?? []), one]);
    index = { said: new Map(history.said.map((one) => [one.key, one])), tasks: new Map(history.tasks.map((one) => [one.key, one])), saidIn };
    indexes.set(history, index);
  }
  return index;
}

/** What was said that this failure may go back to: what the user linked, the answers in the task, other words sent into it, the same for the tasks it was part of, the message that started it. Newest first in each. */
export function leadsOf(history: History, links: readonly Link[], failure: Failure): readonly Lead[] {
  const { said, tasks, saidIn } = indexOf(history);
  const leads: Lead[] = [];
  const add = (one: Said | undefined, tie: Tie, of?: string) => {
    if (one !== undefined && one.at <= failure.at && !leads.some((lead) => lead.said.key === one.key)) leads.push({ said: one, tie, ...(of === undefined ? {} : { of }) });
  };
  add(said.get(links.find((link) => link.failure === failure.key)?.said ?? ""), "linked");
  // Up through the tasks it was part of, the nearest first.
  const up = new Map<string, Task>();
  for (let task = tasks.get(failure.task); task !== undefined && !up.has(task.key); task = tasks.get(task.parent ?? "")) up.set(task.key, task);
  for (const task of up.values()) {
    const words = saidIn.get(task.key) ?? [];
    const own = task.key === failure.task;
    for (const one of words.filter(isDecision)) add(one, own ? "answer" : "above", own ? undefined : task.title);
    for (const one of words) add(one, own ? "word" : "above", own ? undefined : task.title);
  }
  for (const task of up.values()) add(said.get(task.origin ?? ""), task.key === failure.task ? "message" : "aboveMessage", task.key === failure.task ? undefined : task.title);
  return leads;
}

/** The leads to show with a failure. Only the user's link picks one: of several things said in the task, the record can't tell which mattered. */
export function causesOf(history: History, links: readonly Link[], failure: Failure): readonly Lead[] {
  const leads = leadsOf(history, links, failure);
  if (leads[0]?.tie === "linked") return leads.slice(0, 1);
  const own = leads.filter((lead) => lead.tie === "answer" || lead.tie === "word");
  const above = leads.filter((lead) => lead.tie === "above");
  return own.length > 0 ? own : above.length > 0 ? above : leads.slice(0, 1);
}

/** Everything the user said before the failure, newest first: what they may link instead. */
export const saidBefore = (history: History, failure: Failure): readonly Said[] => history.said.filter((one) => one.at <= failure.at).reverse();

/** The failures shown with each thing said. */
export function ledTo(history: History, links: readonly Link[]): ReadonlyMap<string, readonly Failure[]> {
  const map = new Map<string, Failure[]>();
  for (const failure of history.failures) for (const { said } of causesOf(history, links, failure)) map.set(said.key, [...(map.get(said.key) ?? []), failure]);
  return map;
}

// The moments to stop at ----------------------------------------------------------------------

export interface Stop {
  readonly at: number;
  readonly words: string;
}
const STEP: Partial<Record<State, string>> = { done: "Finished", failed: "Failed", stopped: "Stopped" };
/** Every change worth stopping at, oldest first. */
export function stopsOf(history: History, links: readonly Link[]): readonly Stop[] {
  const linked = new Set(links.map((link) => link.said));
  const stops: Stop[] = [];
  for (const task of history.tasks) {
    stops.push({ at: task.steps[0]!.at, words: `New task: ${asOf(task, task.steps[0]!.at).title}` });
    for (const { at, state } of task.steps) if (STEP[state] !== undefined) stops.push({ at, words: `${STEP[state]}: ${asOf(task, at).title}` });
  }
  for (const { at, prompt } of history.questions) stops.push({ at, words: `Asked: ${short(prompt, 80)}` });
  for (const one of history.said) if (one.kind !== "message" || linked.has(one.key)) stops.push({ at: one.at, words: `${one.kind === "passed" ? "Answered" : "You said"}: ${short(one.words, 80)}` });
  return stops.sort(byTime).filter((stop, index, all) => all[index + 1]?.at !== stop.at);
}

export const MONTH = 30 * DAY;
/** Where the slider starts: the day of the first thing on record, and never more than 30 days back. In the first 24 hours, just before that first thing, so it isn't all squeezed to one end. */
export function firstDay(history: History, now: number): number {
  const first = Math.min(now, ...history.tasks.map((task) => task.steps[0]!.at), ...history.questions.map((one) => one.at), ...history.said.map((one) => one.at));
  if (now - first < DAY) return Math.floor(first - Math.max(1_000, (now - first) / 16));
  return startOfDay(Math.max(first, now - MONTH));
}

/** How long, in words: "8 days", "3 hours". */
export function span(ms: number): string {
  const many = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;
  if (ms < 90_000) return "moments";
  if (ms < 90 * 60_000) return many(Math.round(ms / 60_000), "minute");
  if (ms < 36 * 3_600_000) return many(Math.round(ms / 3_600_000), "hour");
  return many(Math.round(ms / DAY), "day");
}

/** Where a key takes the handle: arrows to the next change, Page keys by a day. `null` is now, `undefined` a key that isn't ours. */
export function keyTarget(key: string, at: number, from: number, now: number, stops: readonly Stop[]): number | null | undefined {
  const day = (by: number) => {
    const to = new Date(at);
    to.setDate(to.getDate() + by);
    // Where a clock change skips midnight, the day after starts at midnight again.
    const time = at === startOfDay(at) ? startOfDay(to.getTime()) : to.getTime();
    return time >= now ? null : Math.max(from, time);
  };
  if (key === "ArrowLeft" || key === "ArrowDown") return stops.filter((stop) => stop.at < at && stop.at >= from).at(-1)?.at ?? from;
  if (key === "ArrowRight" || key === "ArrowUp") return stops.find((stop) => stop.at > at)?.at ?? null;
  if (key === "PageDown") return day(-1);
  if (key === "PageUp") return day(1);
  if (key === "Home") return from;
  if (key === "End") return null;
  return undefined;
}

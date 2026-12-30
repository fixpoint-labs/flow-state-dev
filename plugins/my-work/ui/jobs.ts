/**
 * The work you asked for, piece by piece, worked out from what Workstation reports: what was said in a
 * conversation, and the tasks that were handed out from it. Pure.
 */
import { DAY, from, isOpen, keyOf, SILENT_AFTER, type Task } from "./rules";

/** One message of a conversation. */
export interface Line {
  readonly requestId: string;
  /** `you` for what you wrote. A teammate's message to another is neither, and is left out. */
  readonly by: "you" | "teammate";
  readonly ts: number;
  readonly text: string;
}
/** What the conversation itself recorded of who caused what. Empty where its history wasn't read that far back. */
export interface Trail {
  /** The request during which each task was filed. */
  readonly filedIn: Readonly<Record<string, string>>;
  /** The tasks whose end each follow-up request was about. */
  readonly about: Readonly<Record<string, readonly string[]>>;
  /** Why a request came to nothing, and when, for each that did. */
  readonly failed: Readonly<Record<string, Failure>>;
  /** The newest requests and how each stands, oldest first. */
  readonly turns: readonly Turn[];
}
export interface Failure {
  readonly why: string;
  readonly at: number;
}
/** One request of a conversation, as Workstation lists its newest ones. */
export interface Turn {
  readonly id: string;
  readonly status: string;
  readonly startedAt: number;
  readonly endedAt: number | null;
  readonly error: { readonly message: string } | null;
}
/** What a conversation keeps besides words. */
export interface Recorded {
  readonly type: string;
  readonly requestId?: string;
  readonly ts?: number;
  readonly message?: string;
  readonly dataType?: string;
  readonly value?: { readonly taskId?: string; readonly kind?: string };
}
export function trailOf(items: readonly Recorded[], turns: readonly Turn[] = []): Trail {
  const filedIn: Record<string, string> = {};
  const about: Record<string, string[]> = {};
  const failed: Record<string, Failure> = {};
  for (const { type, ts, message, dataType, value, requestId } of items) {
    if (requestId === undefined) continue;
    if (type === "error" && message !== undefined) failed[requestId] = { why: message, at: ts ?? 0 };
    if (value?.taskId === undefined) continue;
    // The turn that filed a task says so. The task's own changes may come from any turn, but for the one that added it.
    if (dataType === "workforce:task") filedIn[value.taskId] = requestId;
    if (dataType === "task-change" && value.kind === "added") filedIn[value.taskId] ??= requestId;
    if (dataType === "workforce:result") (about[requestId] ??= []).push(value.taskId);
  }
  // The list of requests knows best how each stands. Only older ones are left to what was written at the time.
  for (const { id, status, endedAt, startedAt, error } of turns) {
    delete failed[id];
    if (status === "failed") failed[id] = { why: error?.message ?? "It stopped without saying why.", at: endedAt ?? startedAt };
  }
  return { filedIn, about, failed, turns };
}
/** A request handed over here. It counts as work even when no task comes of it. */
export interface Handed {
  readonly id: string;
  readonly session: string;
  readonly lead: string;
  /** What was sent. */
  readonly title: string;
  readonly at: number;
  /** The work it is more of: a change to it, or a piece to sort out. */
  readonly of?: string;
}
export interface Job {
  readonly key: string;
  readonly session: string;
  /** The teammate who took the request and hands out the pieces. */
  readonly lead: string;
  /** What you asked for, in your words. The first piece's title when nobody asked, as for a routine. */
  readonly title: string;
  /** The title is your own words, not a teammate's. */
  readonly yours: boolean;
  /** You asked for something else in the same words. */
  readonly twin: boolean;
  readonly at: number;
  /** When you last asked for something about it. */
  readonly askedAt: number;
  readonly pieces: readonly Task[];
  readonly state: "open" | "ready" | "lost";
  /** The questions it stopped to ask you, by id. */
  readonly asks: readonly string[];
  readonly answer?: string;
  /** The answer is from before the last piece came in, so it doesn't cover it. */
  readonly early: boolean;
  /** What you last said about it since you asked for it. */
  readonly then?: { readonly text: string; readonly rescue: boolean };
  /** Why the last thing you asked came to nothing. */
  readonly why?: string;
  /** When the last of it came in. */
  readonly endedAt: number;
  /** You wrote in the same conversation since, so you have been past it. */
  readonly passed: boolean;
}
export interface Conversation {
  readonly session: string;
  readonly lead: string;
  readonly lines: readonly Line[];
  readonly trail: Trail;
  readonly tasks: readonly Task[];
  readonly handed: readonly Handed[];
  /** From when on the conversation was read. What is older is left out, not guessed at. */
  readonly from: number;
  /** What a teammate stopped to ask you in it: during which request, and when. */
  readonly asks: readonly { readonly id: string; readonly requestId: string | undefined; readonly at: number }[];
}

/** A reply and the tasks it hands out are read separately. Wait this long for the two to agree. */
const SETTLE = 4_000;
/** How long a request may go without a reply, a task or a question, while its teammate has nothing else to answer. */
const LOST_AFTER = 30_000;
export const WEEK = 7 * DAY;

const endOf = (task: Task) => task.completedAt ?? task.updatedAt ?? task.createdAt ?? 0;
export const isSilent = (task: Task, now: number) => task.status === "running" && now - (task.updatedAt ?? 0) >= SILENT_AFTER;

/**
 * The conversations with work in them, newest first, and since when. A task's own conversation is left out: what it
 * hands on is part of that task. `always` are read whatever is in them: a question or a failure there may have no task.
 */
export function sessionsOf(tasks: readonly Task[], handed: readonly Handed[], now: number, always: readonly { session: string; lead: string }[] = []): { session: string; lead: string; since: number }[] {
  const runs = new Set(tasks.flatMap((task) => (task.run === null || task.run.sessionId === task.ownerSessionId ? [] : [task.run.sessionId])));
  const found = new Map<string, { lead: string; at: number; since: number }>();
  const add = (session: string, lead: string, at: number, since: number) => {
    const was = found.get(session);
    found.set(session, { ...(was === undefined || at > was.at ? { lead, at } : was), since: Math.min(since, was?.since ?? since) });
  };
  for (const { session, lead } of always) add(session, lead, now, now);
  for (const task of tasks) if (!runs.has(task.ownerSessionId) && (isOpen(task) || now - endOf(task) < WEEK)) add(task.ownerSessionId, from(task), isOpen(task) ? now : endOf(task), task.createdAt ?? now);
  for (const one of handed) if (now - one.at < WEEK) add(one.session, one.lead, one.at, one.at);
  return [...found].sort(([, a], [, b]) => b.at - a.at).map(([session, { lead, since }]) => ({ session, lead, since }));
}

const CHANGE = ". Change that answer, not the request: ";
/** Your words about an answer. Sent as yours, so it quotes only what you wrote yourself, never what a teammate did. */
export function changeOf({ title, yours, twin, pieces }: Job, message: string): string {
  // The same words twice need more to tell them apart.
  const task = twin && pieces.length > 0 ? ` (task ${pieces[0]!.id})` : "";
  const which = yours ? `to my request “${title.length > 200 ? `${title.slice(0, 200).trimEnd()}…` : title}”${task}` : `about task ${pieces[0]!.id}`;
  return `This is about your answer ${which}${CHANGE}${message}`;
}
/** Asks whoever handed `task` out to look into it. They have it in their own conversation, so its id is enough. */
export const rescueOf = (task: Task, silent: boolean) =>
  silent ? `Task ${task.id} says it is running, but it has stopped responding. Check on it, and start it again if it is still needed.` : `Task ${task.id} failed. Work out why, and try again if that makes sense.`;

/** Which work a message of yours is more of, read back from the message, so that every browser and window can tell. */
interface More {
  readonly task?: string;
  readonly title?: string;
  readonly text: string;
  readonly rescue: boolean;
}
function moreOf(message: string): More | undefined {
  const rescued = /^Task (\S+) (?:failed\. Work out why|says it is running, but it has stopped responding)/.exec(message);
  if (rescued !== null) return { task: rescued[1]!, text: message, rescue: true };
  const at = message.indexOf(CHANGE);
  const about = /^This is about your answer (?:about task (\S+)|to my request “([^]*)”(?: \(task (\S+)\))?)$/.exec(at === -1 ? "" : message.slice(0, at));
  if (about === null) return undefined;
  const task = about[1] ?? about[3];
  return { ...(task === undefined ? {} : { task }), ...(about[2] === undefined ? {} : { title: about[2] }), text: message.slice(at + CHANGE.length), rescue: false };
}
const isTitled = (text: string, title: string) => (title.endsWith("…") ? text.startsWith(title.slice(0, -1)) : text === title);

/** When you last asked for each failed or silent task to be sorted out. */
export function rescues(messages: readonly { readonly text: string; readonly at: number }[]): ReadonlyMap<string, number> {
  const when = new Map<string, number>();
  for (const { text, at } of messages) {
    const more = moreOf(text);
    if (more?.rescue) when.set(more.task!, Math.max(at, when.get(more.task!) ?? 0));
  }
  return when;
}

interface Asked {
  readonly id: string;
  readonly text: string;
  readonly at: number;
  readonly of?: string;
}
export function jobsOf({ session, lead, lines, trail, tasks, handed, from: start, asks: stopped }: Conversation, now: number): Job[] {
  // In the order they were filed, so a piece keeps its place on the card when its state changes.
  const mine = tasks.filter((task) => task.ownerSessionId === session && (task.createdAt ?? 0) >= start).sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || (a.id < b.id ? -1 : 1));
  const own = handed.filter((one) => one.session === session && one.at >= start);
  const heard = lines.filter((line) => line.by === "you");
  const known = new Set(heard.map((line) => line.requestId));
  // The plugin's own note of a request counts until the conversation was read again. After that only what it is more of does.
  const asked: Asked[] = [
    ...heard.map((line) => ({ id: line.requestId, text: line.text, at: line.ts, of: own.find((one) => one.id === line.requestId)?.of })),
    ...own.filter((one) => !known.has(one.id)).map(({ id, title, at, of }) => ({ id, text: title, at, of })),
  ].sort((a, b) => a.at - b.at);
  const byId = new Map(asked.map((one) => [one.id, one]));

  /** Your request that led to request `id`, step by step back through the tasks between them. */
  const origin = (id: string | undefined, steps = 0): string | undefined => (id === undefined || steps > 50 ? undefined : byId.has(id) ? id : origin(trail.filedIn[trail.about[id]?.[0] ?? ""], steps + 1));
  /** The work a request of yours belongs to. It is work of its own, unless it is more of something. */
  const workOfAsk = (id: string, steps = 0): string => {
    const { text, at, of } = byId.get(id)!;
    if (of !== undefined) return of;
    const more = steps > 50 ? undefined : moreOf(text);
    if (more === undefined) return id;
    const task = mine.find((one) => one.id === more.task);
    if (task !== undefined) return workOfTask(task, steps + 1);
    const first = more.title === undefined ? undefined : asked.filter((one) => one.at <= at && one.id !== id && isTitled(one.text, more.title!)).at(-1);
    return first === undefined ? id : workOfAsk(first.id, steps + 1);
  };
  const workOfTask = (task: Task, steps = 0): string => {
    const by = trail.filedIn[task.id];
    // By time only where nothing says who filed it.
    const began = by !== undefined ? origin(by) : asked.filter((one) => one.at <= (task.createdAt ?? 0)).at(-1)?.id;
    // Nobody asked for it here: a routine, say. It is a piece of work of its own.
    return began === undefined ? keyOf(task) : workOfAsk(began, steps);
  };

  const groups = new Map<string, Task[]>();
  for (const one of own) groups.set(workOfAsk(one.id), []);
  for (const task of mine) {
    const key = workOfTask(task);
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  const said = lines.filter((line) => line.by === "teammate" && line.text !== "");
  /** Whose piece ended last before `ts`: what a teammate says by itself follows that. */
  const after = (ts: number) => [...groups].flatMap(([key, pieces]) => pieces.filter((task) => !isOpen(task) && endOf(task) <= ts).map((task) => ({ key, at: endOf(task) }))).sort((a, b) => b.at - a.at)[0]?.key;
  /** The work a reply or a question belongs to: the request it was made for, else the piece that had just ended. */
  const workOf = (requestId: string | undefined, ts: number) => {
    const began = origin(requestId);
    return began === undefined ? after(ts) : workOfAsk(began);
  };
  /** The same for a reply that may cover pieces of several requests. */
  const worksOf = ({ requestId, ts }: Line) => {
    const about = byId.has(requestId) ? [] : (trail.about[requestId] ?? []).flatMap((id) => mine.filter((task) => task.id === id));
    return about.length > 0 ? about.map((task) => workOfTask(task)) : [workOf(requestId, ts)];
  };
  // No task came of these, and they may have been made elsewhere: what waits for you, and what failed in the past day.
  for (const { requestId } of stopped) {
    const key = origin(requestId);
    if (key !== undefined && !groups.has(workOfAsk(key))) groups.set(workOfAsk(key), []);
  }
  const failures = Object.entries(trail.failed).map(([id, failure]) => ({ id, ...failure }));
  for (const { id, at } of failures) if (byId.has(id) && now - at < DAY && !groups.has(workOfAsk(id))) groups.set(workOfAsk(id), []);

  const more = new Map<string, Asked[]>();
  for (const one of asked) {
    const key = workOfAsk(one.id);
    if (key !== one.id) more.set(key, [...(more.get(key) ?? []), one]);
  }
  const lastAsk = (key: string) => more.get(key)?.at(-1) ?? byId.get(key);
  const asking = stopped.map((one) => ({ id: one.id, key: workOf(one.requestId, one.at) }));
  const busy = new Set(trail.turns.filter((turn) => turn.status === "in_progress").map((turn) => workOf(turn.id, turn.startedAt)));
  const failing = failures.map((one) => ({ ...one, key: workOf(one.id, one.at) }));
  const spokenIn = new Set(said.map((line) => line.requestId));
  const spoken = said.map((line) => ({ ...line, keys: worksOf(line) }));
  /** Until when the teammate had other things to answer, one after another, from `ts` on. What it owes you comes after those. */
  const heldUp = (ts: number) => trail.turns.reduce((until, turn) => (turn.startedAt <= until + LOST_AFTER ? Math.max(until, turn.status === "in_progress" ? now : (turn.endedAt ?? turn.startedAt)) : until), ts);
  const all = [...groups].map(([key, pieces]): Job => {
    const root = byId.get(key);
    const last = lastAsk(key);
    const at = root?.at ?? pieces[0]?.createdAt ?? last?.at ?? 0;
    const since = last?.at ?? at;
    const answer = spoken.filter((line) => line.keys.includes(key)).at(-1);
    const ended = Math.max(0, ...pieces.map(endOf));
    const asks = asking.filter((one) => one.key === key).map((one) => one.id);
    // A reply that was begun before the last piece came in doesn't cover it. Its own follow-up does.
    const covered = pieces.every((task) => {
      const about = Object.keys(trail.about).filter((id) => trail.about[id]!.includes(task.id));
      return about.length === 0 ? (answer?.ts ?? 0) >= endOf(task) : about.some((id) => spokenIn.has(id));
    });
    const told = answer !== undefined && covered && answer.ts >= since;
    const why = failing.filter((one) => one.key === key && one.at >= since && one.at >= (answer?.ts ?? 0)).sort((a, b) => a.at - b.at).at(-1)?.why;
    const open = pieces.some(isOpen) || asks.length > 0 || busy.has(key);
    const latest = Math.max(ended, since, answer?.ts ?? 0);
    const state = open ? "open" : why !== undefined ? "lost" : (told ? now - latest < SETTLE : now - heldUp(latest) < LOST_AFTER) ? "open" : told || (ended >= since && pieces.length > 0) ? "ready" : "lost";
    const then = more.has(key) ? moreOf(last!.text) : undefined;
    // What came to nothing is news too.
    const endedAt = Math.max(ended, answer?.ts ?? 0, state === "lost" ? since : 0) || at;
    return {
      key,
      session,
      lead,
      title: root === undefined ? (pieces[0]?.title ?? then?.text ?? last?.text ?? "") : (moreOf(root.text)?.text ?? root.text),
      yours: root !== undefined,
      twin: root !== undefined && asked.some((one) => one !== root && one.text === root.text),
      at,
      pieces,
      state,
      asks,
      early: answer !== undefined && !covered,
      ...(answer === undefined ? {} : { answer: answer.text }),
      ...(more.has(key) ? { then: { text: then?.text ?? last!.text, rescue: then?.rescue ?? false } } : {}),
      ...(why === undefined ? {} : { why }),
      askedAt: since,
      endedAt,
      passed: asked.some((one) => one.at > endedAt),
    };
  });
  return all.filter((job) => job.state === "open" || now - job.endedAt < WEEK);
}

/** The failed pieces nothing was done about: you didn't ask for it, and no later piece of the same work got through. */
export const unresolved = ({ pieces }: Job, rescued: ReadonlyMap<string, number>): readonly Task[] =>
  pieces.filter((task) => task.status === "failed" && (rescued.get(task.id) ?? 0) < endOf(task) && !pieces.some((one) => one.status === "done" && (one.createdAt ?? 0) >= endOf(task)));

/**
 * Why finished work still wants something from you, or `undefined` when it is simply finished. Everything Workstation
 * knows for sure comes first. Only what an answer asks of you is read from its words, by `asks`.
 */
export type Reason = "kept" | "lost" | "failed" | "asks";
export function reasonOf(job: Job, { kept, done, rescued, asks }: { kept: boolean; done: boolean; rescued: ReadonlyMap<string, number>; asks: (answer: string) => boolean }): Reason | undefined {
  if (kept) return "kept";
  if (done) return undefined;
  if (job.state === "lost") return "lost";
  if (unresolved(job, rescued).length > 0) return "failed";
  return job.answer !== undefined && asks(job.answer) ? "asks" : undefined;
}

/**
 * The work you asked for, piece by piece, worked out from what Teammates reports: what was said in a
 * conversation, and the tasks that were handed out from it. Pure.
 */
import { from, isOpen, keyOf, SILENT_AFTER, type Task } from "./rules";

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
  /** The task whose end each follow-up request was about. */
  readonly about: Readonly<Record<string, string>>;
  /** Why a request came to nothing, for each that did. */
  readonly failed: Readonly<Record<string, string>>;
}
/** What a conversation keeps besides words. */
export interface Recorded {
  readonly type: string;
  readonly requestId?: string;
  readonly message?: string;
  readonly dataType?: string;
  readonly value?: { readonly taskId?: string; readonly kind?: string };
}
export function trailOf(items: readonly Recorded[]): Trail {
  const filedIn: Record<string, string> = {};
  const about: Record<string, string> = {};
  const failed: Record<string, string> = {};
  for (const { type, message, dataType, value, requestId } of items) {
    if (requestId === undefined) continue;
    if (type === "error" && message !== undefined) failed[requestId] = message;
    if (value?.taskId === undefined) continue;
    // The turn that filed a task says so. The task's own changes may come from any turn, but for the one that added it.
    if (dataType === "workforce:task") filedIn[value.taskId] = requestId;
    if (dataType === "task-change" && value.kind === "added") filedIn[value.taskId] ??= requestId;
    if (dataType === "workforce:result") about[requestId] ??= value.taskId;
  }
  return { filedIn, about, failed };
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
}
export interface Conversation {
  readonly session: string;
  readonly lead: string;
  readonly lines: readonly Line[];
  readonly trail: Trail;
  readonly tasks: readonly Task[];
  readonly handed: readonly Handed[];
  /** A reply is being written. */
  readonly replying: boolean;
  /** What a teammate stopped to ask you in it: during which request, and when. */
  readonly asks: readonly { readonly id: string; readonly requestId: string | undefined; readonly at: number }[];
}

/** A reply and the tasks it hands out are read separately. Wait this long for the two to agree. */
const SETTLE = 4_000;
/** How long a request may go without a reply, a task or a question. */
const LOST_AFTER = 30_000;
export const WEEK = 7 * 24 * 60 * 60_000;

const endOf = (task: Task) => task.completedAt ?? task.updatedAt ?? task.createdAt ?? 0;
/** When the newest finished task that you or a teammate handed out came in. Zero while there is none, or while its conversation has more under way. */
export function newestResult(tasks: readonly Task[], now: number): number {
  const top = new Set(sessionsOf(tasks, [], now).map((one) => one.session));
  for (const task of tasks) if (isOpen(task)) top.delete(task.ownerSessionId);
  return Math.max(0, ...tasks.filter((task) => top.has(task.ownerSessionId) && task.status !== "cancelled").map(endOf));
}
export const isSilent = (task: Task, now: number) => task.status === "running" && now - (task.updatedAt ?? 0) >= SILENT_AFTER;

/** The conversations with work in them, newest first. A task's own conversation is left out: what it hands on is part of that task. */
export function sessionsOf(tasks: readonly Task[], handed: readonly Handed[], now: number): { session: string; lead: string }[] {
  const runs = new Set(tasks.flatMap((task) => (task.run === null || task.run.sessionId === task.ownerSessionId ? [] : [task.run.sessionId])));
  const newest = new Map<string, { lead: string; at: number }>();
  const add = (session: string, lead: string, at: number) => {
    if (at > (newest.get(session)?.at ?? 0)) newest.set(session, { lead, at });
  };
  for (const task of tasks) if (!runs.has(task.ownerSessionId) && (isOpen(task) || now - endOf(task) < WEEK)) add(task.ownerSessionId, from(task), isOpen(task) ? now : endOf(task));
  for (const one of handed) if (now - one.at < WEEK) add(one.session, one.lead, one.at);
  return [...newest].sort(([, a], [, b]) => b.at - a.at).map(([session, { lead }]) => ({ session, lead }));
}

const CHANGE = ". Change that answer, not the request: ";
/** Your words about an answer. Sent as yours, so it quotes only what you wrote yourself, never what a teammate did. */
export function changeOf({ title, yours, pieces }: Job, message: string): string {
  const which = yours ? `to my request “${title.length > 200 ? `${title.slice(0, 200).trimEnd()}…` : title}”` : `about task ${pieces[0]!.id}`;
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
  const about = /^This is about your answer (?:about task (\S+)|to my request “([^]*)”)$/.exec(at === -1 ? "" : message.slice(0, at));
  if (about === null) return undefined;
  return { ...(about[1] === undefined ? { title: about[2]! } : { task: about[1] }), text: message.slice(at + CHANGE.length), rescue: false };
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
export function jobsOf({ session, lead, lines, trail, tasks, handed, replying, asks: stopped }: Conversation, now: number): Job[] {
  const mine = tasks.filter((task) => task.ownerSessionId === session);
  const own = handed.filter((one) => one.session === session);
  const heard = lines.filter((line) => line.by === "you");
  const known = new Set(heard.map((line) => line.requestId));
  // The plugin's own note of a request counts until the conversation was read again. After that only what it is more of does.
  const asked: Asked[] = [
    ...heard.map((line) => ({ id: line.requestId, text: line.text, at: line.ts, of: own.find((one) => one.id === line.requestId)?.of })),
    ...own.filter((one) => !known.has(one.id)).map(({ id, title, at, of }) => ({ id, text: title, at, of })),
  ].sort((a, b) => a.at - b.at);
  const byId = new Map(asked.map((one) => [one.id, one]));

  /** Your request that led to request `id`, step by step back through the tasks between them. */
  const origin = (id: string | undefined, steps = 0): string | undefined => (id === undefined || steps > 50 ? undefined : byId.has(id) ? id : origin(trail.filedIn[trail.about[id] ?? ""], steps + 1));
  /** The work a request of yours belongs to. It is work of its own, unless it is more of something. */
  const workOfAsk = (id: string, steps = 0): string => {
    const { text, at, of } = byId.get(id)!;
    if (of !== undefined) return of;
    const more = steps > 50 ? undefined : moreOf(text);
    if (more === undefined) return id;
    if (more.title !== undefined) {
      const first = asked.filter((one) => one.at <= at && one.id !== id && isTitled(one.text, more.title!)).at(-1);
      return first === undefined ? id : workOfAsk(first.id, steps + 1);
    }
    const task = mine.find((one) => one.id === more.task);
    return task === undefined ? id : workOfTask(task, steps + 1);
  };
  const workOfTask = (task: Task, steps = 0): string => {
    const start = origin(trail.filedIn[task.id]) ?? asked.filter((one) => one.at <= (task.createdAt ?? 0)).at(-1)?.id;
    // Nobody asked for it here: a routine, say. It is a piece of work of its own.
    return start === undefined ? keyOf(task) : workOfAsk(start, steps);
  };

  const groups = new Map<string, Task[]>();
  for (const one of own) groups.set(workOfAsk(one.id), []);
  for (const task of mine) {
    const key = workOfTask(task);
    groups.set(key, [...(groups.get(key) ?? []), task]);
  }
  const more = new Map<string, Asked[]>();
  for (const one of asked) {
    const key = workOfAsk(one.id);
    if (key !== one.id) more.set(key, [...(more.get(key) ?? []), one]);
  }
  const lastAsk = (key: string) => more.get(key)?.at(-1) ?? byId.get(key);
  const said = lines.filter((line) => line.by === "teammate" && line.text !== "");
  /** Whose piece ended last before `ts`: what a teammate says by itself follows that. */
  const after = (ts: number) => [...groups].flatMap(([key, pieces]) => pieces.filter((task) => !isOpen(task) && endOf(task) <= ts).map((task) => ({ key, at: endOf(task) }))).sort((a, b) => b.at - a.at)[0]?.key;
  /** The work a reply or a question belongs to: the request it was made for, else the piece that had just ended. */
  const workOf = (requestId: string | undefined, ts: number) => {
    const start = origin(requestId);
    return start === undefined ? after(ts) : workOfAsk(start);
  };
  const asking = stopped.map((one) => ({ id: one.id, key: workOf(one.requestId, one.at) }));
  const newest = [...groups.keys()].sort((a, b) => (lastAsk(b)?.at ?? 0) - (lastAsk(a)?.at ?? 0))[0];
  return [...groups].map(([key, pieces]): Job => {
    const root = byId.get(key);
    const last = lastAsk(key);
    const at = root?.at ?? pieces[0]?.createdAt ?? last?.at ?? 0;
    const since = last?.at ?? at;
    const answer = said.filter((line) => workOf(line.requestId, line.ts) === key).at(-1);
    const ended = Math.max(0, ...pieces.map(endOf));
    const asks = asking.filter((one) => one.key === key).map((one) => one.id);
    const told = answer !== undefined && answer.ts >= ended && answer.ts >= since;
    const why = told || last === undefined ? undefined : trail.failed[last.id];
    // A conversation says that a reply is being written, not which. It is the newest request's, or for work that nothing was said about yet.
    const open = pieces.some(isOpen) || asks.length > 0 || (replying && (key === newest || !told));
    const quiet = now - Math.max(ended, since);
    const state = open ? "open" : told ? (now - answer.ts < SETTLE ? "open" : "ready") : why === undefined && quiet < LOST_AFTER ? "open" : ended >= since && pieces.length > 0 ? "ready" : "lost";
    const then = more.has(key) ? moreOf(last!.text) : undefined;
    return {
      key,
      session,
      lead,
      title: root === undefined ? (pieces[0]?.title ?? then?.text ?? last?.text ?? "") : (moreOf(root.text)?.text ?? root.text),
      yours: root !== undefined,
      at,
      pieces,
      state,
      asks,
      early: answer !== undefined && answer.ts < ended,
      ...(answer === undefined ? {} : { answer: answer.text }),
      ...(more.has(key) ? { then: { text: then?.text ?? last!.text, rescue: then?.rescue ?? false } } : {}),
      ...(why === undefined ? {} : { why }),
      askedAt: since,
      // What came to nothing is news too.
      endedAt: Math.max(ended, answer?.ts ?? 0, state === "lost" ? since : 0) || at,
    };
  });
}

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
}
/** A request handed over in the office. It counts as work even when no task comes of it. */
export interface Handed {
  readonly id: string;
  readonly session: string;
  readonly lead: string;
  readonly title: string;
  readonly at: number;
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
  readonly pieces: readonly Task[];
  readonly state: "open" | "ready" | "lost";
  /** It stopped to ask you something. */
  readonly asks: boolean;
  readonly answer?: string;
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
  readonly asks: readonly { readonly requestId: string | undefined; readonly at: number }[];
}

/** A reply and the tasks it hands out are read separately. Wait this long for the two to agree. */
const SETTLE = 4_000;
/** How long a request may go without a reply, a task or a question. */
const LOST_AFTER = 30_000;
export const WEEK = 7 * 24 * 60 * 60_000;

const endOf = (task: Task) => task.completedAt ?? task.updatedAt ?? task.createdAt ?? 0;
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

export function jobsOf({ session, lead, lines, trail, tasks, handed, replying, asks: stopped }: Conversation, now: number): Job[] {
  const asks = lines.filter((line) => line.by === "you");
  const yours = new Set(asks.map((line) => line.requestId));
  /** Your request that led to request `id`, step by step back through the tasks between them. */
  const origin = (id: string | undefined, steps = 0): string | undefined => (id === undefined || steps > 50 ? undefined : yours.has(id) ? id : origin(trail.filedIn[trail.about[id] ?? ""], steps + 1));
  const mine = tasks.filter((task) => task.ownerSessionId === session);
  const groups = new Map<string, { title: string; yours: boolean; at: number; pieces: Task[] }>();
  // Read from the office's own note first, so a request shows before the conversation was read again.
  for (const one of handed) if (one.session === session) groups.set(one.id, { title: one.title, yours: true, at: one.at, pieces: [] });
  for (const task of mine) {
    const start = origin(trail.filedIn[task.id]);
    const ask = start === undefined ? asks.filter((line) => line.ts <= (task.createdAt ?? 0)).at(-1) : asks.find((line) => line.requestId === start);
    // Nobody asked for it here: a routine, say. It is a piece of work of its own.
    const key = ask?.requestId ?? keyOf(task);
    const group = groups.get(key) ?? { title: ask?.text ?? task.title, yours: ask !== undefined, at: ask?.ts ?? task.createdAt ?? 0, pieces: [] };
    group.pieces.push(task);
    groups.set(key, group);
  }
  const said = lines.filter((line) => line.by === "teammate" && line.text !== "");
  /** Whose piece ended last before `ts`: what a teammate says by itself follows that. */
  const after = (ts: number) => [...groups].flatMap(([key, { pieces }]) => pieces.filter((task) => !isOpen(task) && endOf(task) <= ts).map((task) => ({ key, at: endOf(task) }))).sort((a, b) => b.at - a.at)[0]?.key;
  /** The work a reply or a question belongs to: the request it was made for, else the piece that had just ended. */
  const workOf = (requestId: string | undefined, ts: number) => (requestId !== undefined && groups.has(requestId) ? requestId : (origin(requestId) ?? after(ts)));
  const asking = new Set(stopped.map((one) => workOf(one.requestId, one.at)));
  const newest = [...groups].sort(([, a], [, b]) => b.at - a.at)[0]?.[0];
  return [...groups].map(([key, { title, yours: own, at, pieces }]): Job => {
    const answer = said.filter((line) => workOf(line.requestId, line.ts) === key).at(-1);
    const ended = Math.max(0, ...pieces.map(endOf));
    const last = Math.max(ended, answer?.ts ?? 0);
    const told = answer !== undefined && answer.ts >= ended;
    // A conversation says that a reply is being written, not which. It is the newest request's, or for work that nothing was said about yet.
    const open = pieces.some(isOpen) || asking.has(key) || (replying && (key === newest || !told));
    const state = open ? "open" : told ? (now - last < SETTLE ? "open" : "ready") : pieces.length > 0 ? (now - ended < LOST_AFTER ? "open" : "ready") : now - at < LOST_AFTER ? "open" : "lost";
    return { key, session, lead, title, yours: own, at, pieces, state, asks: asking.has(key), ...(answer === undefined ? {} : { answer: answer.text }), endedAt: last || at };
  });
}

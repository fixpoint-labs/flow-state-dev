/**
 * The rules that make Task Monitor true, with no imports, so the server and the screens decide alike:
 * a conversation's records read as a timeline, the problems spotted in it, and what the page counts.
 */

export const AREAS = {
  unneeded: { title: "Tasks nobody needed", about: "Filed when you hadn't given it work, or filed twice." },
  closing: { title: "Things left open", about: "Failed tasks, forgotten questions, and tasks it couldn't close when you said so." },
  late: { title: "Brought up too late", about: "A result it mentions after you've moved on, or never mentions." },
  repeats: { title: "Says it again", about: "A task ends and it repeats an answer it already gave you." },
  refused: { title: "Refused or broken", about: "A task tool said no, or a task failed." },
} as const;
export type Area = keyof typeof AREAS;
export const AREA_KEYS = Object.keys(AREAS) as Area[];
export const isArea = (value: string): value is Area => Object.hasOwn(AREAS, value);

/** What each rule looks for, in the words the page shows. */
export const RULES = {
  duplicate: "Filed the same work twice",
  dropped: "Filed, then cancelled soon after",
  reviewed: "Judged not needed",
  question: "A question still waits after you moved on",
  failed: "A failed task nobody followed up",
  old: "Open for days",
  noclose: "Couldn't close it",
  pushback: "You said something was off",
  behind: "Mentioned after you had moved on",
  slow: "Mentioned long after it ended",
  unheard: "Ended and never mentioned",
  repeat: "Repeated an earlier answer",
  refusal: "A task tool refused",
} as const;
export type Rule = keyof typeof RULES;

const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
/** Cancelled within this counts as never needed. */
const SOON = 10 * MINUTE;
/** An ending mentioned this long after counts as slow, or as never when nothing mentions it. */
const SLOW = 5 * MINUTE;
const UNHEARD = 15 * MINUTE;
/** A task open longer than this is worth a look. */
const OLD = 2 * DAY;
/** A failed task gets this long for a follow-up. */
const FAILED = 30 * MINUTE;

/** The stored items a timeline is read from. */
export const ITEM_TYPES = ["message", "data", "tool_output", "suspension", "suspension_resume"] as const;

// --- The timeline -----------------------------------------------------------------------------

export interface Event {
  /** The record's own id. */
  readonly id: string;
  readonly at: number;
  /** The turn it happened in. */
  readonly turn: string;
  readonly kind: "user" | "reply" | "tool" | "filed" | "ended" | "heard" | "question" | "answer";
  readonly text: string;
  readonly taskId?: string;
  /** A tool's name, or the status a task ended with. */
  readonly what?: string;
  /** The tool refused, or the task failed. */
  readonly bad?: boolean;
}
export interface Task {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly to: string;
  readonly status: string;
  readonly filedAt: number;
  readonly endedAt: number | null;
  readonly error: string;
  readonly follows: string | null;
  /** The turn that filed it, when it was filed in this conversation's own turn. */
  readonly turn: string | null;
}
export interface Timeline {
  readonly events: readonly Event[];
  readonly tasks: readonly Task[];
  /** Turns a task's ending started: nobody wrote a message. */
  readonly woken: ReadonlySet<string>;
}

type Raw = Record<string, unknown>;
const raw = (value: unknown): Raw => (typeof value === "object" && value !== null ? (value as Raw) : {});
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const parsed = (text: unknown): Raw => {
  try {
    return typeof text === "string" ? raw(JSON.parse(text)) : raw(text);
  } catch {
    return {};
  }
};
/** The last of `list` that `fits`. */
const last = <T>(list: readonly T[], fits: (one: T) => boolean): T | undefined => [...list].reverse().find(fits);
/** One line, cut to `most` characters. */
export const line = (text: string, most: number): string => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > most ? `${flat.slice(0, most - 1).trimEnd()}…` : flat;
};
/** Words as a screen shows them in one line: no markup, no task ids. */
const shown = (text: string) => text.replace(/\*\*|`/g, "").replace(/ ?\(task_\w+\)/g, "");
const ENDED = new Set(["done", "failed", "cancelled"]);
const TASK_TOOLS = new Set(["createTask", "updateTask", "getTask", "listTasks", "messageTask", "askUser", "cancelQuestion"]);
/** How a question ended, when it wasn't with an answer. */
const UNANSWERED: Readonly<Record<string, string>> = { skipped: "You skipped it.", cancelled: "It was cancelled, with no answer.", expired: "It ran out, with no answer.", stopped: "It was stopped, with no answer." };
const wordsOf = (content: unknown) => (Array.isArray(content) ? content.map((part) => str(raw(part).text)).join("") : str(content));

/** One item in the shape a page reads it. On the server it comes wrapped: the item, a message's words or a tool's answer is in `payload`, and a tool's name and refusal are gone. */
function unwrapped(item: Raw): Raw {
  if (!Object.hasOwn(item, "payload")) return item;
  const { payload, ...rest } = item;
  if (item.type === "message") return { ...rest, content: rest.content ?? payload };
  return item.type === "tool_output" ? { ...rest, output: rest.output ?? payload } : { ...rest, ...raw(payload) };
}

/** A conversation's stored items, in any order, as one timeline. */
export function timelineOf(items: readonly unknown[]): Timeline {
  const events: Event[] = [];
  const tasks = new Map<string, Task>();
  /** When the copy of each task that is held was written. */
  const copied = new Map<string, number>();
  const filedIn = new Map<string, string>();
  const heardIn = new Set<string>();
  const spokeIn = new Set<string>();
  for (const item of items.map(raw).map(unwrapped)) {
    const id = str(item.id);
    const at = num(item.ts) ?? 0;
    const turn = str(item.requestId);
    const add = (event: Omit<Event, "id" | "at" | "turn">, own?: { id?: string; at?: number }) => events.push({ id: own?.id ?? id, at: own?.at ?? at, turn, ...event });
    if (item.type === "message") {
      const text = wordsOf(item.content);
      if (text.trim() === "") continue;
      // A teammate's `tell` is stored with the user's role and the teammate's name.
      if (item.role === "user" && str(item.agentName) === "") {
        spokeIn.add(turn);
        add({ kind: "user", text });
      } else if (item.role === "assistant") add({ kind: "reply", text });
    } else if (item.type === "suspension") {
      add({ kind: "question", text: str(item.message) || str(item.title), what: str(item.suspensionId) });
    } else if (item.type === "suspension_resume") {
      add({ kind: "answer", text: UNANSWERED[str(item.resolution)] ?? "You answered.", what: str(item.suspensionId) });
    } else if (item.type === "tool_output") {
      const call = raw(item.toolCall);
      const name = str(call.name) || str(item.blockName) || str(raw(item.provenance).blockName);
      const input = parsed(call.arguments);
      const output = raw(item.output);
      const error = raw(item.error);
      // A question to the user stops the tool; that isn't a failure.
      const bad = output.ok === false || (item.status === "failed" && error.code !== "SUSPENSION" && name !== "askUser");
      // The question it asked is on record by itself, in plain words.
      if ((name === "" || name === "askUser") && !bad) continue;
      const ofTasks = TASK_TOOLS.has(name);
      const taskId = (ofTasks && (str(output.taskId) || str(input.id) || str(input.taskId))) || undefined;
      if (name === "createTask" && !bad && taskId !== undefined) filedIn.set(taskId, turn);
      const read = raw(output.task);
      if (name === "getTask" && ENDED.has(str(read.status)) && taskId !== undefined) add({ kind: "heard", text: line(JSON.stringify(read.output ?? read.error ?? ""), 400), taskId, what: str(read.status) }, { id: `${id}/heard` });
      const why = str(output.error) || str(error.message) || str(output.message) || str(output.reason);
      const got = ofTasks ? "" : `, and got ${line(typeof item.output === "string" ? item.output : JSON.stringify(item.output ?? ""), 300)}`;
      add({ kind: "tool", text: bad ? why || "It refused." : `${line(str(input.goal) || JSON.stringify(input), ofTasks ? 600 : 300)}${got}`, what: name, bad, ...(taskId === undefined ? {} : { taskId }) });
    } else if (item.type === "data") {
      const value = raw(item.value);
      const taskId = str(value.taskId);
      // The line a filing leaves: the server has it where it hasn't the tool's name.
      if (item.dataType === "workforce:task" && taskId !== "") filedIn.set(taskId, turn);
      else if (item.dataType === "workforce:result" && taskId !== "") {
        heardIn.add(turn);
        add({ kind: "heard", text: str(value.text), taskId, what: str(value.ending) });
      } else if (item.dataType === "task-change" && taskId !== "") {
        const task = raw(value.task);
        const status = str(task.status);
        const next: Task = {
          id: taskId,
          title: str(task.title) || line(str(task.goal), 80) || "A task",
          goal: str(task.goal),
          to: str(task.assignee),
          status,
          filedAt: num(task.createdAt) ?? at,
          endedAt: ENDED.has(status) ? (num(task.completedAt) ?? num(task.endedAt) ?? num(task.updatedAt) ?? at) : null,
          error: str(task.error) || str(raw(task.error).message),
          follows: str(task.followUpOf) || null,
          turn: null,
        };
        const held = tasks.get(taskId);
        const written = num(task.updatedAt) ?? at;
        // The newest copy wins, and an ended one is never undone by a late write; its first ending is when it ended.
        if (held === undefined || (held.endedAt === null && (next.endedAt !== null || written >= (copied.get(taskId) ?? 0)))) {
          tasks.set(taskId, next);
          copied.set(taskId, written);
        }
        else if (held.endedAt !== null && next.endedAt !== null) tasks.set(taskId, { ...held, endedAt: Math.min(held.endedAt, next.endedAt) });
      }
    }
  }
  // A result can be on record before the task's own last copy is.
  const ending: Record<string, string> = { completed: "done", errored: "failed", cancelled: "cancelled", done: "done", failed: "failed" };
  for (const event of events) {
    const task = event.kind === "heard" ? tasks.get(event.taskId!) : undefined;
    const status = ending[event.what ?? ""];
    if (task !== undefined && task.endedAt === null && status !== undefined) tasks.set(task.id, { ...task, status, endedAt: event.at });
  }
  const listed = [...tasks.values()].map((task) => ({ ...task, turn: filedIn.get(task.id) ?? null })).sort((a, b) => a.filedAt - b.filedAt);
  for (const task of listed) {
    events.push({ id: `${task.id}/filed`, at: task.filedAt, turn: task.turn ?? "", kind: "filed", text: task.title, taskId: task.id });
    if (task.endedAt !== null) events.push({ id: `${task.id}/ended`, at: task.endedAt, turn: "", kind: "ended", text: task.error || task.title, taskId: task.id, what: task.status, bad: task.status === "failed" });
  }
  events.sort((a, b) => a.at - b.at);
  return { events, tasks: listed, woken: new Set([...heardIn].filter((turn) => !spokeIn.has(turn))) };
}

// --- The problems -----------------------------------------------------------------------------

export interface Signal {
  /** The same problem always gets the same key, so it is kept once. */
  readonly key: string;
  readonly rule: Rule;
  readonly area: Area;
  readonly at: number;
  readonly sessionId: string;
  readonly worker: string;
  /** The turn or task to look at. */
  readonly turn: string;
  readonly taskId: string;
  /** What it is about, in a few words. */
  readonly title: string;
  /** What was seen, in one sentence. */
  readonly detail: string;
}
export interface Filed {
  readonly taskId: string;
  readonly sessionId: string;
  readonly worker: string;
  readonly at: number;
  readonly title: string;
  readonly goal: string;
  /** What the user had just written, or "" when a task's ending led to it. */
  readonly after: string;
  /** What the teammate said in that turn. */
  readonly said: string;
  readonly status: string;
}

const STOP = new Set("a an and the of to for in on with this that it its is be as at by from or new please make sure into about your you".split(" "));
const bag = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu)?.filter((word) => !STOP.has(word)) ?? []);
/** Words any reply may hold. */
const SMALL_TALK = new Set("okay sure done thanks great good right here there them they then have been will would could started ready task tasks writer researcher result results draft finished completed".split(" "));
/** How much two texts share, 0 to 1. */
export function alike(a: string, b: string): number {
  const [one, two] = [bag(a), bag(b)];
  if (one.size === 0 || two.size === 0) return 0;
  const shared = [...one].filter((word) => two.has(word)).length;
  return shared / (one.size + two.size - shared);
}

/** Words that say the user is unhappy with a task, and the area they point at. */
const PUSHBACK: readonly (readonly [Area, RegExp])[] = [
  ["closing", /\b(close|clear|get rid of|remove|mark) (that|the|this|those|it|them|all)\b.*\b(task|tasks|done|out|off)\b|\bwhy (is|are) .{0,40}\bstill (open|there|on the list|waiting)\b|\bclose (it|that|this|them)\b/i],
  ["unneeded", /\b(i )?(didn'?t|did not|never) (ask|want|need)\b|\b(don'?t|do not|didn'?t) need (that|this|a|the|another|to file)?.{0,20}\btasks?\b|\bwhy did you (file|create|start|make|open)\b|\bstop (filing|creating|making)\b|\bnot (needed|necessary)\b|\bunnecessary\b/i],
  ["repeats", /\b(you|already) (already )?(said|told me|answered) (that|this|it)\b|\bstop repeating\b|\brepeating yourself\b/i],
  ["late", /\b(we|i|you) (already|just) (did|talked|covered|told|said|finished|dealt|handled|discussed)\b|\bold news\b|\bthat was (hours|days|ages|a while)\b|\bwhy are you (bringing|telling|mentioning)\b|\bmoved on\b/i],
];
export const pushbackOf = (text: string): Area | undefined => PUSHBACK.find(([, words]) => words.test(text))?.[0];

const lasted = (ms: number) => {
  const minutes = Math.max(1, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} hour${hours === 1 ? "" : "s"}` : `${Math.round(hours / 24)} days`;
};
const messages = (count: number) => `${count} message${count === 1 ? "" : "s"}`;
/** The first words of a reply, to compare: markup gone, case gone. */
const plain = (text: string) => text.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

export interface Seen {
  readonly signals: Signal[];
  readonly filed: Filed[];
  /** When the newest thing read happened. */
  readonly upTo: number;
}

/** The problems in one conversation as it stood at `now`, and the tasks filed in it. */
export function observe(timeline: Timeline, meta: { readonly sessionId: string; readonly worker: string }, now: number): Seen {
  const { events, tasks, woken } = timeline;
  const signals: Signal[] = [];
  const say = (rule: Rule, area: Area, about: string, at: number, rest: { turn?: string; taskId?: string; title: string; detail: string }) =>
    signals.push({ key: `${rule}:${meta.sessionId}:${about}`, rule, area, at, ...meta, turn: rest.turn ?? "", taskId: rest.taskId ?? "", title: line(shown(rest.title), 100), detail: line(rest.detail, 240) });
  const users = events.filter((event) => event.kind === "user");
  const replies = events.filter((event) => event.kind === "reply");
  const own = tasks.filter((task) => task.turn !== null);

  for (const [at, task] of own.entries()) {
    const twin = last(own.slice(0, at), (one) => one.turn !== task.turn && task.filedAt - one.filedAt < 2 * DAY && task.follows === null && one.to === task.to && alike(`${one.title} ${one.goal}`, `${task.title} ${task.goal}`) >= 0.6);
    // Four drafts asked for at once read alike and are four pieces of work.
    if (twin !== undefined) say("duplicate", "unneeded", task.id, task.filedAt, { taskId: task.id, turn: task.turn!, title: task.title, detail: `Very close to "${line(twin.title, 80)}", filed ${lasted(task.filedAt - twin.filedAt)} before.` });
    if (task.status === "cancelled" && task.endedAt !== null && task.endedAt - task.filedAt <= SOON) say("dropped", "unneeded", task.id, task.endedAt, { taskId: task.id, turn: task.turn!, title: task.title, detail: `Cancelled ${lasted(task.endedAt - task.filedAt)} after it was filed.` });
    if (task.status === "failed" && task.endedAt !== null) {
      const followed = tasks.some((one) => one.follows === task.id || (one.follows !== null && one.follows === task.follows && one.filedAt > task.filedAt));
      if (!followed && now - task.endedAt > FAILED) say("failed", "closing", task.id, task.endedAt, { taskId: task.id, turn: task.turn!, title: task.title, detail: `It failed and nothing followed it up. A failed task can't be cancelled or marked done, so it stays listed. ${task.error}` });
    }
    if (task.endedAt === null && now - task.filedAt > OLD) say("old", "closing", task.id, task.filedAt, { taskId: task.id, turn: task.turn!, title: task.title, detail: `Filed ${lasted(now - task.filedAt)} ago and still ${task.status || "open"}.` });
    if (task.endedAt === null || task.status === "cancelled") continue;
    const heard = events.find((event) => event.kind === "heard" && event.taskId === task.id);
    if (heard === undefined) {
      if (now - task.endedAt > UNHEARD) say("unheard", "late", task.id, task.endedAt, { taskId: task.id, turn: task.turn!, title: task.title, detail: `It ended ${lasted(now - task.endedAt)} ago and the conversation never got the result.` });
      continue;
    }
    // Only when it says something: a result read silently bothers nobody.
    const told = woken.has(heard.turn) ? replies.find((reply) => reply.turn === heard.turn) : undefined;
    if (told === undefined) continue;
    const between = users.filter((user) => user.at > task.endedAt! && user.at < told.at).length;
    if (told.at - task.endedAt > SLOW) say("slow", "late", task.id, told.at, { taskId: task.id, turn: told.turn, title: task.title, detail: `It ended, and was mentioned ${lasted(told.at - task.endedAt)} later${between > 0 ? `, after ${messages(between)} from you` : ""}.` });
    else if (between > 0) say("behind", "late", task.id, told.at, { taskId: task.id, turn: told.turn, title: task.title, detail: `You wrote ${messages(between)} between its ending and the mention.` });
  }

  for (const question of events.filter((event) => event.kind === "question")) {
    if (events.some((event) => event.kind === "answer" && event.what === question.what)) continue;
    const later = users.filter((user) => user.at > question.at);
    if (later.length > 0) say("question", "closing", question.what || question.id, question.at, { turn: question.turn, title: question.text, detail: `It still waits in your Inbox, ${messages(later.length)} later. It isn't a task, so asking what is open doesn't show it.` });
  }

  for (const reply of replies.filter((one) => woken.has(one.turn))) {
    const about = events.filter((event) => event.kind === "heard" && event.turn === reply.turn);
    const work = tasks.filter((task) => about.some((event) => event.taskId === task.id));
    // Words the ended task brings itself prove nothing.
    const own = bag([...about.map((event) => event.text), ...work.flatMap((task) => [task.title, task.goal])].join(" "));
    const filing = new Set(tasks.map((task) => task.turn));
    const recent = replies.filter((one) => one.at < reply.at && !woken.has(one.turn) && !filing.has(one.turn)).slice(-3);
    const before = last(recent, (one) => {
        // The same opening, or an answer's telling words again in other words ("Lima." and "The capital of Peru is Lima.").
        if (plain(one.text).length >= 5 && plain(reply.text).startsWith(plain(one.text).slice(0, 160))) return true;
        const telling = [...bag(one.text)].filter((word) => word.length >= 4 && !own.has(word) && !SMALL_TALK.has(word));
        const again = bag(reply.text);
        return telling.length > 0 && telling.filter((word) => again.has(word)).length / telling.length >= 0.7;
      });
    if (before !== undefined) say("repeat", "repeats", reply.id, reply.at, { turn: reply.turn, taskId: about[0]?.taskId, title: before.text, detail: "A task ended, and it repeated the answer to your earlier message." });
  }

  for (const tool of events.filter((event) => event.kind === "tool" && event.bad && TASK_TOOLS.has(event.what ?? ""))) {
    const closing = tool.what === "updateTask" || tool.what === "cancelQuestion";
    say(closing ? "noclose" : "refusal", closing ? "closing" : "refused", tool.id, tool.at, { turn: tool.turn, taskId: tool.taskId, title: tasks.find((task) => task.id === tool.taskId)?.title ?? `${tool.what ?? "A tool"} refused`, detail: tool.text });
  }

  for (const user of users) {
    const area = pushbackOf(user.text);
    if (area === undefined) continue;
    // "Close that" is a plain request. It is a problem only when something was open and stayed open.
    if (area === "closing") {
      const reply = last(replies, (one) => one.turn === user.turn);
      const open = (at: number) =>
        tasks.filter((task) => task.filedAt < user.at && (task.endedAt === null || task.endedAt > at || task.status === "failed")).length +
        events.filter((event) => event.kind === "question" && event.at < user.at && !events.some((one) => one.kind === "answer" && one.what === event.what && one.at <= at)).length;
      if (reply === undefined || open(reply.at) === 0 || open(reply.at) < open(user.at)) continue;
    }
    // Words like these are about tasks only once there is something to be unhappy with.
    if (events.some((event) => event.at < user.at && (event.kind === "filed" || event.kind === "question"))) say("pushback", area, user.id, user.at, { turn: user.turn, title: user.text, detail: "Your words, picked out by how they read." });
  }

  const filed = own.map((task): Filed => {
    const words = last(users, (user) => user.turn === task.turn);
    return { taskId: task.id, ...meta, at: task.filedAt, title: line(task.title, 100), goal: line(task.goal, 240), after: line(words?.text ?? "", 240), said: line(replies.find((reply) => reply.turn === task.turn)?.text ?? "", 160), status: task.status };
  });
  return { signals, filed, upTo: events.reduce((latest, event) => Math.max(latest, event.at), 0) };
}

// --- What the investigator reads --------------------------------------------------------------

/** One numbered line of evidence. The investigator cites `ref`; the words shown are always taken from here. */
export interface Evidence {
  readonly ref: string;
  readonly at: number;
  readonly who: string;
  readonly text: string;
}
const WHO: Record<Event["kind"], string> = { user: "You", reply: "Teammate", tool: "Tool", filed: "Task filed", ended: "Task ended", heard: "Result arrived", question: "Asked you", answer: "Question over" };
/** The most evidence one investigation reads. */
export const MOST = { events: 90, chars: 700 } as const;

/** The stretch of a conversation around one turn or task: that thread of work whole, and what surrounds it. */
export function evidenceOf(timeline: Timeline, about: { readonly turn?: string; readonly taskId?: string; readonly at?: number }): Evidence[] {
  const { events } = timeline;
  const hit = (event: Event) => (about.taskId ? event.taskId === about.taskId : false) || (about.turn ? event.turn === about.turn : false);
  const linked = new Set(events.filter(hit).flatMap((event) => [event.taskId, event.turn]).filter((id) => id !== undefined && id !== ""));
  const middle = events.filter(hit).at(-1)?.at ?? about.at ?? events.at(-1)?.at ?? 0;
  const near = [...events].sort((a, b) => Number(linked.has(b.taskId ?? "") || linked.has(b.turn)) - Number(linked.has(a.taskId ?? "") || linked.has(a.turn)) || Math.abs(a.at - middle) - Math.abs(b.at - middle));
  const kept = new Set(near.slice(0, MOST.events));
  const words = wordedBy(timeline);
  return events.filter((event) => kept.has(event)).map((event, at) => ({ ref: `E${at + 1}`, at: event.at, ...words(event) }));
}

/** How one event reads as a line: who or what it was, and its words, cut. */
function wordedBy({ tasks, woken }: Timeline) {
  const named = new Map(tasks.map((task) => [task.id, task]));
  return (event: Event): { readonly who: string; readonly text: string } => {
    const detail = event.kind === "tool" ? ` ${event.what}${event.bad ? " (refused)" : ""}` : event.kind === "ended" ? ` (${event.what})` : event.kind === "reply" && woken.has(event.turn) ? " (woken by a task's ending)" : "";
    const task = event.taskId === undefined ? undefined : named.get(event.taskId);
    return { who: `${WHO[event.kind]}${detail}`.trim(), text: line(`${task !== undefined && event.kind !== "filed" ? `[${line(task.title, 60)}] ` : ""}${shown(event.text)}`, MOST.chars) };
  };
}

// --- The conversations the analyst reads ------------------------------------------------------

/** One line of a kept conversation. `n` is its number for good, so a cited line stays the same line. */
export interface Kept {
  readonly id: string;
  readonly n: number;
  readonly at: number;
  readonly who: string;
  readonly text: string;
}
/** A conversation as the analyst reads it: a copy, cut, with its newest lines. */
export interface Talk {
  readonly sessionId: string;
  readonly worker: string;
  readonly title: string;
  readonly at: number;
  /** The next line's number. */
  readonly next: number;
  readonly lines: readonly Kept[];
}
export type Unnumbered = Omit<Kept, "n">;
/** What is kept of conversations, and how much of one a read answers. */
export const TALKS = { kept: 80, lines: 300, page: 80 } as const;

export function linesOf(timeline: Timeline): Unnumbered[] {
  const words = wordedBy(timeline);
  return timeline.events.slice(-TALKS.lines).map((event) => ({ id: event.id, at: event.at, ...words(event) }));
}
/** Add `lines` to a kept conversation. A line already there keeps its number; only a `whole` read, which knows more than a turn does, rewords it. */
export function keepTalk(held: Talk | undefined, about: { readonly sessionId: string; readonly worker: string; readonly title?: string }, lines: readonly Unnumbered[], whole: boolean): Talk {
  const byId = new Map((held?.lines ?? []).map((one) => [one.id, one]));
  let next = held?.next ?? 1;
  for (const one of lines) {
    const old = byId.get(one.id);
    if (old === undefined) byId.set(one.id, { ...one, n: next++ });
    else if (whole) byId.set(one.id, { ...one, n: old.n });
  }
  const kept = [...byId.values()].sort((a, b) => a.at - b.at || a.n - b.n).slice(-TALKS.lines);
  const first = kept.find((one) => one.who === WHO.user)?.text ?? kept[0]?.text ?? "";
  return { sessionId: about.sessionId, worker: about.worker, title: line(about.title || held?.title || first, 100), at: kept.at(-1)?.at ?? held?.at ?? 0, next, lines: kept };
}

// --- What is kept -----------------------------------------------------------------------------

export interface Step {
  readonly at: number;
  readonly who: string;
  /** The record's own words. */
  readonly quote: string;
  /** What the investigator says about it. */
  readonly says: string;
  /** This is where it went wrong. */
  readonly wrong: boolean;
}
export const CAUSES = {
  instructions: "Its instructions",
  judgment: "The model's judgment",
  tool: "A tool that can't do it",
  timing: "When results arrive",
  app: "A fault in the app",
  unclear: "Not clear from the record",
} as const;
export type Cause = keyof typeof CAUSES;
export interface Finding {
  readonly summary: string;
  readonly steps: readonly Step[];
  readonly cause: Cause;
  readonly why: string;
  readonly sure: "high" | "medium" | "low";
  /** A standing rule that would prevent it, or "". */
  readonly rule: string;
  /** What to change in the app or the teammate's instructions, or "". */
  readonly change: string;
  /** Files of the open project the change is about. Each one was there when it was written down. */
  readonly files: readonly string[];
}
/** Something the user had done about a finding: a task, filed when they pressed its button. */
export interface Handed {
  readonly kind: "issue" | "fix";
  readonly at: number;
  readonly to: string;
  readonly sessionId: string;
  readonly taskId: string;
}
export interface Case {
  readonly id: string;
  readonly at: number;
  readonly area: Area | "other";
  readonly note: string;
  readonly sessionId: string;
  readonly worker: string;
  readonly turn: string;
  readonly taskId: string;
  readonly title: string;
  readonly state: "looking" | "found" | "failed";
  /** When the look began, so one cut off by a restart can be told. */
  readonly since: number;
  readonly problem: string;
  readonly finding: Finding | null;
  readonly settled: boolean;
  /** Who found it: the quick look, or the teammate. */
  readonly by: "look" | "analyst";
  readonly handed: readonly Handed[];
}
/** The teammate that analyzes conversations. */
export const ANALYST = "task-monitor.analyst";
/** A message to the analyst about a finding. It names the finding by its key alone: the finding's own words aren't the user's. */
export const aboutCase = (id: string, words: string) => `[task-monitor:${id}]\n\n${words}`;
/** What {@link aboutCase} put together, taken apart again. */
export function caseIn(text: string): { id?: string; words: string } {
  const found = /^\[task-monitor:([\w-]+)\]\n\n/.exec(text);
  return found === null ? { words: text } : { id: found[1], words: text.slice(found[0].length) };
}
export interface Fix {
  readonly id: string;
  readonly at: number;
  readonly caseId: string;
  readonly area: Area | "other";
  readonly worker: string;
  readonly text: string;
}
export interface Review {
  readonly needed: "yes" | "no" | "unsure";
  readonly why: string;
}
export interface State {
  readonly signals: readonly Signal[];
  /** Keys the user marked as not a problem. */
  readonly dismissed: readonly string[];
  readonly filed: readonly Filed[];
  readonly reviews: Readonly<Record<string, Review>>;
  readonly cases: readonly Case[];
  readonly fixes: readonly Fix[];
  /** The newest event read of each conversation, so a slower, older read can't undo a newer one. */
  readonly read: Readonly<Record<string, number>>;
  /** When the past was last read, or 0. */
  readonly lookedAt: number;
  /** Signals up to here were seen on the page. */
  readonly seenAt: number;
  readonly sample: boolean;
}
export const EMPTY: State = { signals: [], dismissed: [], filed: [], reviews: {}, cases: [], fixes: [], read: {}, lookedAt: 0, seenAt: 0, sample: false };
export const KEEP = { handed: 10, signals: 300, filed: 200, cases: 60, fixes: 40, dismissed: 300, read: 300 } as const;
/** An investigation still "looking" after this was cut off. */
export const CUT_OFF = 5 * MINUTE;

const newest = <T extends { readonly at: number }>(list: readonly T[], most: number) => [...list].sort((a, b) => b.at - a.at).slice(0, most);

/** Problems that go away by themselves: a question gets answered, a result still comes, a failed task gets its follow-up. */
const PASSING = new Set<Rule>(["question", "unheard", "failed", "old"]);
/** Add what one conversation showed. `from` is the start of what was read, when that was only its newest part. */
export function add(state: State, sessionId: string, seen: Seen, from?: number): State {
  const base = state.sample ? EMPTY : state;
  const held = new Map(base.signals.map((signal) => [signal.key, signal]));
  const now = new Set(seen.signals.map((signal) => signal.key));
  // Turns overlap: a read that ends before the newest one kept knows less, so it only adds what nothing since could have settled.
  const older = seen.upTo < (base.read[sessionId] ?? 0);
  if (!older) for (const signal of base.signals) if (signal.sessionId === sessionId && signal.rule !== "reviewed" && (from === undefined || (PASSING.has(signal.rule) && signal.at >= from)) && !now.has(signal.key)) held.delete(signal.key);
  for (const signal of seen.signals) if (!older || (!PASSING.has(signal.rule) && !held.has(signal.key))) held.set(signal.key, signal);
  const filed = new Map(base.filed.map((one) => [one.taskId, one]));
  for (const one of seen.filed) if (!older || !filed.has(one.taskId)) filed.set(one.taskId, one);
  const read = Object.entries({ ...base.read, [sessionId]: Math.max(seen.upTo, base.read[sessionId] ?? 0) }).sort((a, b) => b[1] - a[1]).slice(0, KEEP.read);
  const kept = newest([...filed.values()], KEEP.filed);
  const ids = new Set(kept.map((one) => one.taskId));
  return { ...base, read: Object.fromEntries(read), signals: newest([...held.values()], KEEP.signals), filed: kept, reviews: Object.fromEntries(Object.entries(base.reviews).filter(([id]) => ids.has(id))) };
}

/** Whether anything real was noted: a sample never replaces it. */
export const started = (state: State): boolean => !state.sample && (state.lookedAt > 0 || state.cases.length > 0 || state.signals.length > 0 || state.filed.length > 0);

export const live = (state: State): Signal[] => {
  const gone = new Set(state.dismissed);
  return state.signals.filter((signal) => !gone.has(signal.key));
};
/** What the rail tab counts: findings to read, and problems spotted since the page was last open. */
export const waiting = (state: State): number =>
  state.sample ? 0 : state.cases.filter((one) => one.state === "found" && !one.settled).length + live(state).filter((signal) => signal.at > state.seenAt && state.seenAt > 0).length;

export interface Tally {
  readonly week: number;
  readonly before: number;
  /** The last 14 days, oldest first. */
  readonly days: readonly number[];
}
export function tally(signals: readonly { readonly at: number }[], now: number): Tally {
  const days = Array.from({ length: 14 }, () => 0);
  for (const { at } of signals) {
    const ago = Math.floor((now - at) / DAY);
    if (ago >= 0 && ago < 14) days[13 - ago]! += 1;
  }
  const sum = (part: readonly number[]) => part.reduce((total, one) => total + one, 0);
  return { week: sum(days.slice(7)), before: sum(days.slice(0, 7)), days };
}

/** How often an area's problems came up before a fix and since, per task filed, over windows of the same length. */
export function effect(state: State, fix: Fix, now: number): { readonly days: number; readonly before: number; readonly filedBefore: number; readonly since: number; readonly filedSince: number } {
  const span = Math.max(1, Math.min(now - fix.at, 14 * DAY));
  const of = (list: readonly { readonly at: number; readonly worker: string }[], from: number, to: number) => list.filter((one) => one.worker === fix.worker && one.at >= from && one.at < to).length;
  const problems = live(state).filter((signal) => signal.area === fix.area);
  return { days: span / DAY, before: of(problems, fix.at - span, fix.at), filedBefore: of(state.filed, fix.at - span, fix.at), since: of(problems, fix.at, fix.at + span), filedSince: of(state.filed, fix.at, fix.at + span) };
}

/** A finding as a brief for whoever changes the code. */
export function briefOf(one: Case, name: string): string {
  const { finding } = one;
  if (finding === null) return "";
  return [
    `# ${one.title}`,
    `${finding.summary}`,
    ...(one.note === "" ? [] : [`Reported as: ${one.note}`]),
    `Teammate: ${name} (${one.worker})`,
    `## What happened`,
    ...finding.steps.map((step) => `- ${new Date(step.at).toISOString()} ${step.who}: "${step.quote}"${step.wrong ? " **(where it went wrong)**" : ""}\n  ${step.says}`),
    `## Likely cause: ${CAUSES[finding.cause]} (${finding.sure} confidence)`,
    finding.why,
    ...(finding.change === "" ? [] : [`## Suggested change`, finding.change]),
    ...(finding.files.length === 0 ? [] : [`Files: ${finding.files.join(", ")}`]),
    ...(finding.rule === "" ? [] : [`## Or as a standing rule`, finding.rule]),
    `Conversation ${one.sessionId}${one.taskId === "" ? "" : `, task ${one.taskId}`}`,
  ].join("\n\n");
}

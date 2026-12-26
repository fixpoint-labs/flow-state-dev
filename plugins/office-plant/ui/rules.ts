/** What the plant looks like and why, and what the day holds: pure rules over Teammates' own inbox. */

/** How a question can be answered from here. `elsewhere`: it needs more than words. */
export type How = "words" | "yesno" | "elsewhere";
/** Where an answer goes: the task's board, or the stopped reply that waits for it. */
export type Route =
  | { readonly kind: "task"; readonly flowId: string; readonly sessionId: string; readonly action: string; readonly taskId: string }
  | { readonly kind: "suspension"; readonly flowId: string; readonly requestId: string; readonly suspensionId: string };

/** One thing that waits on the user. */
export interface Question {
  readonly id: string;
  readonly prompt: string;
  /** The title of the task it holds, when it holds one. */
  readonly task: string | null;
  /** The id of the teammate it came from, when known. */
  readonly from: string | null;
  /** The id of the teammate whose conversation shows it, which for a task is the one that filed it. */
  readonly holder: string | null;
  readonly since: number;
  /** How many unfinished tasks can't start until the one it holds is done. */
  readonly behind: number;
  readonly how: How;
  /** What a No does to the task: ends it, may end it (Teammates doesn't say), or nothing. */
  readonly no: "ends" | "may end" | "goes on";
  readonly route: Route | null;
}

// The parts read of `workforce-roster`'s `inbox` view.
type Source = { kind: "task" | "suspension"; flowId: string | null; sessionId: string | null; action?: string | null; taskId?: string; requestId?: string; suspensionId?: string };
type Hold = { id: string; source: Source; ask: { kind: string; prompt: string }; openedAt: number; answerable: boolean; detail?: { shape?: string; workerId?: string | null } };
type Task = { id: string; boardRef: string; ownerSessionId: string; title: string; assignee: string | null; owner: string; status: string; error: string | null; deps: readonly string[]; updatedAt: number | null; startedAt: number | null; completedAt: number | null; holds: readonly { id: string; ask: { onReject?: string } }[] };
/** What the plant reads of Teammates' `inbox` view. */
export interface Inbox {
  readonly items: readonly { task: { board: string; taskId: string; title: string; assignee: string | null } | null; holds: readonly Hold[] }[];
  readonly tasks: readonly Task[];
}

function routeOf({ source }: Hold): Route | null {
  const { flowId, sessionId, action, taskId, requestId, suspensionId } = source;
  if (flowId === null) return null;
  if (source.kind === "task") return sessionId && action && taskId ? { kind: "task", flowId, sessionId, action, taskId } : null;
  return requestId && suspensionId ? { kind: "suspension", flowId, requestId, suspensionId } : null;
}

function howOf(hold: Hold): How {
  if (!hold.answerable || routeOf(hold) === null) return "elsewhere";
  if (hold.ask.kind === "question") return "words";
  if (hold.ask.kind === "approval") return "yesno";
  // A stopped reply that takes plain words. A form or a list of choices needs its own card.
  return hold.ask.kind === "input" && hold.detail?.shape === "question" ? "words" : "elsewhere";
}

const ENDED = new Set(["done", "failed", "cancelled"]);

/** How many unfinished tasks of a board wait for `taskId`, straight or through another. */
function behindOf(tasks: readonly Task[], board: string, taskId: string): number {
  const open = tasks.filter((task) => task.boardRef === board && !ENDED.has(task.status));
  const held = new Set([taskId]);
  for (let before = 0; before !== held.size; ) {
    before = held.size;
    for (const task of open) if (task.deps.some((id) => held.has(id))) held.add(task.id);
  }
  return held.size - 1;
}

/** Everything that waits on the user, oldest first. Three questions on one task are three. */
export function questionsOf(inbox: Inbox): Question[] {
  const rules = new Map(inbox.tasks.flatMap((task) => task.holds.map((hold) => [`${task.boardRef} ${task.id} ${hold.id}`, hold.ask.onReject] as const)));
  // A board is called `@<teammate>`, or by its conversation when that names none.
  const holders = new Map(inbox.tasks.map((task) => [task.boardRef, task.owner.startsWith("@") ? task.owner.slice(1) : null] as const));
  return inbox.items
    .flatMap(({ task, holds }) =>
      holds.map((hold): Question => {
        const rule = task === null ? "continue" : hold.source.kind === "task" ? (rules.get(`${task.board} ${task.taskId} ${hold.id}`) ?? "cancel") : undefined;
        return {
          id: hold.id,
          prompt: hold.ask.prompt,
          task: task?.title ?? null,
          from: task?.assignee ?? hold.detail?.workerId ?? null,
          holder: task === null ? (hold.detail?.workerId ?? null) : (holders.get(task.board) ?? null),
          since: hold.openedAt,
          behind: task === null ? 0 : behindOf(inbox.tasks, task.board, task.taskId),
          how: howOf(hold),
          no: rule === undefined ? "may end" : rule === "continue" ? "goes on" : "ends",
          route: routeOf(hold),
        };
      }),
    )
    .sort((a, b) => a.since - b.since);
}

/** A sprout's leaves, and how many finished tasks bring each one after. */
export const SPROUT = 3;
export const GROWS_AT = [1, 4, 10, 25, 60, 150] as const;
/** The most the drawing has room for. */
export const MOST_LEAVES = SPROUT + GROWS_AT.length;
export const MOST_FLOWERS = 5;

/** The plant, as counts. */
export interface Look {
  readonly questions: number;
  /** When the oldest question came, or null. */
  readonly oldest: number | null;
  readonly finished: number;
  readonly today: number;
  readonly leaves: number;
  /** How many leaves hang curled, from the top down. */
  readonly curled: number;
  readonly flowers: number;
}

/** The plant for the `questions` that wait, `finished` tasks in all and `today` of them since midnight. */
export function lookOf(questions: readonly Pick<Question, "since">[], finished: number, today: number): Look {
  const leaves = SPROUT + GROWS_AT.filter((count) => finished >= count).length;
  return {
    questions: questions.length,
    oldest: questions.length === 0 ? null : Math.min(...questions.map((one) => one.since)),
    finished,
    today,
    leaves,
    curled: Math.min(leaves, questions.length),
    flowers: Math.min(MOST_FLOWERS, today),
  };
}

/** How many tasks are done, and how many of them since midnight here. A cancelled or failed one is neither. */
export function finishedOf(inbox: Inbox, now: number): { finished: number; today: number } {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const done = inbox.tasks.filter((task) => task.status === "done");
  return { finished: done.length, today: done.filter((task) => task.completedAt !== null && task.completedAt >= midnight).length };
}

const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;

/** The sidebar's line, four words at most. */
export function lineOf(look: Look): string {
  if (look.questions > 0) return look.questions === 1 ? "1 question waits" : `${look.questions} questions wait`;
  if (look.today > 0) return `${look.today} finished today`;
  return look.finished === 0 ? "Nothing finished yet" : "All caught up";
}

/** How long since `then`, in words, or null when it only just happened. */
export function ageOf(then: number, now: number): string | null {
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return null;
  if (minutes < 60) return count(minutes, "minute");
  if (minutes < 48 * 60) return count(Math.floor(minutes / 60), "hour");
  return count(Math.floor(minutes / 1440), "day");
}

/** Why the plant looks as it does: a heading, and the reason. */
export function whyOf(look: Look, now: number): { title: string; reason: string } {
  if (look.questions > 0) {
    const age = look.oldest === null ? null : ageOf(look.oldest, now);
    const one = look.questions === 1;
    const waited = age === null ? "" : one ? `It has waited ${age}. ` : `The oldest has waited ${age}. `;
    return { title: one ? "1 question waits on you" : `${look.questions} questions wait on you`, reason: `${waited}The plant droops until ${one ? "it’s" : "they’re"} answered.` };
  }
  if (look.finished === 0) return { title: "Nothing finished yet", reason: "Questions from your team, failed tasks and finished work are listed here. The plant droops while questions wait on you." };
  return { title: "You’re all caught up", reason: `Nothing waits on you. ${count(look.finished, "task")} finished${look.today === 0 ? "" : `, ${look.today === look.finished ? (look.today === 1 ? "today" : "all today") : `${look.today} of them today`}`}.` };
}

/** Which finished work to list. */
export type Period = "today" | "yesterday" | "week";
export const PERIODS: Readonly<Record<Period, string>> = { today: "Today", yesterday: "Yesterday", week: "Last 7 days" };

/** One task that ended. */
export interface Ended {
  readonly key: string;
  readonly title: string;
  /** The id of the teammate it was given to. */
  readonly by: string | null;
  readonly at: number;
  /** Why it failed, in one line, when it says. */
  readonly error: string | null;
  readonly place: { readonly sessionId: string; readonly taskId: string };
}

const keyOf = (task: Task) => `${task.boardRef} ${task.id}`;
const placeOf = (task: Task) => ({ sessionId: task.ownerSessionId, taskId: task.id });

/** Midnight here, `days` days before the day of `now`. */
const midnight = (now: number, days: number) => {
  const day = new Date(now);
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() - days).getTime();
};

function endedOf(inbox: Inbox, status: string, from: number, to: number): Ended[] {
  return inbox.tasks
    .flatMap((task): Ended[] => {
      const at = task.completedAt ?? (status === "failed" ? task.updatedAt : null);
      if (task.status !== status || at === null || at < from || at >= to) return [];
      const error = task.error?.split("\n").find((line) => line.trim() !== "")?.trim() ?? null;
      return [{ key: keyOf(task), title: task.title, by: task.assignee, at, error, place: placeOf(task) }];
    })
    .sort((a, b) => b.at - a.at);
}

/** The tasks finished in `period`, newest first. */
export const doneIn = (inbox: Inbox, period: Period, now: number): Ended[] =>
  endedOf(inbox, "done", midnight(now, { today: 0, yesterday: 1, week: 6 }[period]), period === "yesterday" ? midnight(now, 0) : Infinity);

/** The tasks that failed in the last 7 days and still stand so, newest first. */
export const failedOf = (inbox: Inbox, now: number): Ended[] => endedOf(inbox, "failed", midnight(now, 6), Infinity);

/** A task that hasn't ended and doesn't wait on the user. */
export interface Open extends Omit<Ended, "at" | "error"> {
  /** When it was first started, or null while it is in the queue. */
  readonly since: number | null;
}

/** The tasks under way: the longest running first, then those that haven't started. */
export const underWayOf = (inbox: Inbox): Open[] =>
  inbox.tasks
    .filter((task) => !ENDED.has(task.status) && task.holds.length === 0)
    .map((task) => ({ key: keyOf(task), title: task.title, by: task.assignee, since: task.status === "queued" ? null : task.startedAt, place: placeOf(task) }))
    .sort((a, b) => (a.since ?? Infinity) - (b.since ?? Infinity) || 0);

/** The day as Markdown, to paste into an update. Only Teammates' own words and counts. */
export function summaryOf(day: { period: Period; done: readonly Ended[]; failed: readonly Ended[]; working: readonly Open[]; questions: readonly Question[] }, nameOf: (id: string | null) => string | null): string {
  const flat = (text: string) => text.replace(/\s+/g, " ").trim();
  const by = (id: string | null) => (nameOf(id) === null ? "" : ` (${nameOf(id)})`);
  const part = (title: string, lines: readonly string[]) => (lines.length === 0 ? [] : [`**${title}**\n${lines.map((line) => `- ${line}`).join("\n")}`]);
  return [
    `**Finished, ${PERIODS[day.period].toLowerCase()}**\n${day.done.length === 0 ? "Nothing." : day.done.map((one) => `- ${flat(one.title)}${by(one.by)}`).join("\n")}`,
    ...part("Failed, last 7 days", day.failed.map((one) => `${flat(one.title)}${by(one.by)}${one.error === null ? "" : `: ${flat(one.error)}`}`)),
    ...part("In progress", day.working.map((one) => `${flat(one.title)}${by(one.by)}`)),
    ...part("Waiting on me", day.questions.map((one) => `${flat(one.prompt)}${by(one.from)}`)),
  ].join("\n\n");
}

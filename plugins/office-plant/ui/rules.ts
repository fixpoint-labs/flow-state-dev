/** What the plant looks like, and why: pure rules over Teammates' own inbox. */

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
  readonly how: How;
  /** What a No does to the task: ends it, may end it (Teammates doesn't say), or nothing. */
  readonly no: "ends" | "may end" | "goes on";
  readonly route: Route | null;
}

// The parts read of `workforce-roster`'s `inbox` view.
type Source = { kind: "task" | "suspension"; flowId: string | null; sessionId: string | null; action?: string | null; taskId?: string; requestId?: string; suspensionId?: string };
type Hold = { id: string; source: Source; ask: { kind: string; prompt: string }; openedAt: number; answerable: boolean; detail?: { shape?: string; workerId?: string | null } };
type Task = { id: string; boardRef: string; owner: string; status: string; completedAt: number | null; holds: readonly { id: string; ask: { onReject?: string } }[] };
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
  return look.finished === 0 ? "A sprout, for now" : "All well";
}

/** How long since `then`, in words, or null when it only just happened. */
function ageOf(then: number, now: number): string | null {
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
    const waited = age === null ? "" : one ? ` It has waited ${age}.` : ` The oldest has waited ${age}.`;
    return {
      title: one ? "A question waits on you" : `${look.questions} questions wait on you`,
      reason: `That’s why it droops.${waited} ${one ? "Answer it" : "Answer them"} and it stands up again.`,
    };
  }
  if (look.finished === 0) return { title: "A sprout, for now", reason: "It grows when your team finishes work, and droops when questions wait on you." };
  return {
    title: "Standing tall",
    reason: `Nothing waits on you. It has grown on ${count(look.finished, "finished task")}${look.today === 0 ? "" : `, ${look.today === look.finished ? (look.today === 1 ? "today" : "all today") : `${look.today} of them today`}`}.`,
  };
}

/**
 * What the screen works out from one coding board row (harness-manager's
 * `CodingBoardTask`): its status in the screen's four words, who it is for,
 * what waits on you, what it runs on, its times, and what a re-run and an
 * answer send. Functions over the view's row, read with `?.` and `== null`:
 * the screen keeps no row type of its own.
 */
import type { InboxAnswer, RefileOverrides } from "@flow-state-dev/orchestration/inbox";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { leaseLapsed } from "@flow-state-dev/orchestration/tasks";
import type { ReviewAnswer } from "../components/flow-state/review-hold";
import { durationText } from "../components/flow-state/spend";
import type { TaskSignalKind, TaskSignalRun, TaskSignalView } from "../components/flow-state/task-signals";
import { harnessName } from "./harness";

/** A task's status in the screen's words: `cancelled` is its own ending, since a task someone withdrew did not fail. */
export function taskStatus(task: Pick<CodingBoardTask, "status">): "running" | "done" | "failed" | "cancelled" {
  return task.status === "completed" ? "done" : task.status === "errored" ? "failed" : task.status === "cancelled" ? "cancelled" : "running";
}

/**
 * Its run opened pull requests and waits on them to merge or close: the
 * board's `pullRequests`, filled only while that wait is open and unanswered.
 * The panel, the card and the popup all read *PR open* from this one fact.
 */
export const waitsOnPullRequest = (task: Pick<CodingBoardTask, "status" | "pullRequests">): boolean =>
  task.status === "in_progress" && task.pullRequests.length > 0;

/**
 * Open, but doing nothing until its pull request merges or closes. Waiting on
 * you is not idle, even with a pull request open: the next move is yours.
 */
export const isIdle = (task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests">): boolean => waitsOnPullRequest(task) && task.asks.length === 0;

/** Still open and not {@link isIdle}: working, queued, or waiting on you. What *Running* counts. */
export const isActive = (task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests">): boolean => taskStatus(task) === "running" && !isIdle(task);

/** The active coding tasks among `tasks`: what the sidebar's working dot and its *Running N tasks* line count. */
export const activeCoding = (tasks: readonly CodingBoardTask[], isCoding: (id: string) => boolean): CodingBoardTask[] =>
  tasks.filter((t) => isActive(t) && isCoding(workerOf(t)));

/** The worker it was filed for; none for a task filed to nobody. */
export const workerOf = (task: Pick<CodingBoardTask, "assignee">): string => task.assignee ?? "";

/** What it waits on you for while something does: its oldest open hold, as the view read it. */
export const holdOf = (task: Pick<CodingBoardTask, "asks">) => task.asks[0];

/** Its ask's kind as the screen draws it: a question, a review, or another stop. */
export function waitsFor(task: Pick<CodingBoardTask, "asks">): "question" | "review" | "other" | undefined {
  const kind = holdOf(task)?.ask.kind;
  return kind === undefined ? undefined : kind === "question" || kind === "review" ? kind : "other";
}

/**
 * Text as one plain line: control characters, line and paragraph separators
 * and bidi overrides become spaces, runs of whitespace one space, and the ends
 * trimmed. For words a model wrote, such as the command in a run's note, so
 * they can't break a line or reorder what is drawn. React draws it as text.
 */
export function plainLine(text: string): string {
  return text
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The first line of what its oldest hold asks you, as one plain line
 * ({@link plainLine}); `""` with no hold or an empty prompt. Under the
 * panel's *Waiting on You* this is a card's whole now line: the section
 * already says it waits on you.
 */
export const holdPrompt = (task: Pick<CodingBoardTask, "asks">): string =>
  plainLine(holdOf(task)?.ask.prompt?.split("\n").find((line) => line.trim() !== "") ?? "");

/** "PR #5661", "PR #5661, #5662": the pull requests a task waits on. */
const pullRequestNames = (numbers: readonly (number | null)[]) =>
  `PR ${numbers.flatMap((n) => (n === null ? [] : [`#${n}`])).join(", ")}`;

/**
 * What an open task is doing now, in one line for its card: what it waits on
 * (your answer or review, its pull request), else what its run last said on
 * the row (`statusNote`: harness-manager's note of the run's latest activity
 * or phase, the same for every harness), else *Queued* before a run claims it
 * and *Starting…* after. Plain text, one line ({@link plainLine}).
 */
export function nowLine(task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "statusNote">): string {
  const hold = holdOf(task);
  if (hold !== undefined) {
    const kind = waitsFor(task);
    if (kind === "review") return "Waiting on your review";
    const prompt = holdPrompt(task);
    const what = kind === "question" ? "Waiting on your answer" : "Waiting on you";
    return prompt === "" ? what : `${what}: ${prompt}`;
  }
  if (waitsOnPullRequest(task)) return `Waiting on ${pullRequestNames(task.pullRequests)}`;
  if (task.status === "pending") return "Queued";
  const note = plainLine(task.statusNote ?? "");
  return note === "" ? "Starting…" : note;
}

/** The harness a coding task runs on, by the screen's name for it; none for a teammate's task. */
export const harnessOf = (task: Pick<CodingBoardTask, "harness">): string | undefined => (task.harness == null ? undefined : harnessName(task.harness));

/** The model its run reported, when it reported one; never guessed. */
export const modelOf = (task: Pick<CodingBoardTask, "spend">): string | undefined => task.spend?.model ?? undefined;

/** When this attempt's run started: its run link's start, else the task's own (a retry keeps its first start). */
export const attemptStartedAt = (task: Pick<CodingBoardTask, "run" | "startedAt">): number | undefined => task.run?.startedAt ?? task.startedAt;

/**
 * Whether a run is on it now: it is running and holds a lease that hasn't
 * lapsed (the board's rule, `leaseLapsed`: lapsed at its deadline). A task kept
 * open, owing a turn or waiting on its pull request holds none.
 */
export const runsNow = (task: Pick<CodingBoardTask, "status" | "leaseUntil">, now: number): boolean =>
  taskStatus(task) === "running" &&
  task.leaseUntil != null &&
  !leaseLapsed({ status: "in_progress", leaseUntil: task.leaseUntil } as Parameters<typeof leaseLapsed>[0], now);

/**
 * Whether a task's UI should advance a live clock: a non-lapsed lease on an
 * in-progress row and no open hold on the user. A held task has no request in
 * flight, so nothing to count.
 */
export function clockRuns(
  task: Pick<CodingBoardTask, "status" | "leaseUntil" | "asks">,
  now: number,
  _signal?: { kind: TaskSignalKind } | null,
  options: { stale?: boolean } = {},
): boolean {
  if (options.stale === true) return false;
  if (holdOf(task) !== undefined) return false;
  return runsNow(task, now);
}

/**
 * Active time frozen at the hold that stopped the run: from this attempt's
 * start to the hold's `openedAt`. Nothing while a run is on the task, or when
 * no hold time is known.
 */
function frozenActiveMs(
  task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "run" | "startedAt" | "leaseUntil">,
  now: number,
  options: { stale?: boolean } = {},
): number | undefined {
  if (clockRuns(task, now, undefined, options)) return undefined;
  if (taskStatus(task) !== "running") return undefined;
  const start = attemptStartedAt(task);
  const opened = holdOf(task)?.openedAt;
  if (start === undefined || opened == null) return undefined;
  return Math.max(0, opened - start);
}

/**
 * How long this attempt has been active on the card: a live span while a run
 * holds it, otherwise {@link frozenActiveMs}.
 */
export function activeElapsedMs(
  task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "run" | "startedAt" | "leaseUntil">,
  now: number,
  signal?: { kind: TaskSignalKind } | null,
  options: { stale?: boolean } = {},
): number | undefined {
  const start = attemptStartedAt(task);
  if (start === undefined) return undefined;
  if (clockRuns(task, now, signal, options)) return now - start;
  // A stale feed freezes `now`; keep showing where the clock was, without counting up.
  if (options.stale === true && taskStatus(task) === "running") return frozenActiveMs(task, now, options) ?? now - start;
  return frozenActiveMs(task, now, options);
}

/** A panel card's elapsed column: a live clock, a frozen active span, or an ended task's ago. */
export function cardElapsedText(
  task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "run" | "startedAt" | "leaseUntil" | "completedAt" | "updatedAt">,
  now: number,
  signal?: { kind: TaskSignalKind; text: string } | null,
  options: { stale?: boolean } = {},
): string | undefined {
  if (taskStatus(task) !== "running") return signal?.kind === "ended" ? signal.text : undefined;
  const ms = activeElapsedMs(task, now, signal, options);
  return ms === undefined ? undefined : elapsedText(ms);
}

/**
 * How long a still-active task may run before its card calls it
 * *Long-running*: a day. Elapsed time only, from this attempt's start: a task
 * open that long has almost always stalled or been forgotten, and the tag is
 * there to make someone look.
 */
export const LONG_RUNNING_MS = 24 * 60 * 60 * 1000;

/**
 * A task card's elapsed time: the registry's `durationText` ("42s", "2m 23s",
 * "1h 3m") under a day, and days and hours past it ("2d 23h"), so a stalled
 * task never reads as a plausible "71h 24m". The conversation's task card uses
 * the coarser `sinceShort` (TaskCard.tsx) on purpose: a glance, not a clock.
 */
export function elapsedText(ms: number): string {
  const hours = Math.floor(Math.max(0, ms) / 3_600_000);
  return hours < 24 ? durationText(ms) : `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

/** It is still active and this attempt started more than {@link LONG_RUNNING_MS} before `now`. Active is `taskStatus`'s "running", which folds in queued and waiting-on-you, so a review left waiting a day is tagged too; an {@link isIdle} task is not active, so a pull request left open a day is not. */
export function isLongRunning(task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "run" | "startedAt">, now: number): boolean {
  const start = attemptStartedAt(task);
  return isActive(task) && start !== undefined && now - start > LONG_RUNNING_MS;
}

/**
 * A coding board row as the registry's `TaskTime` reads it: the view's
 * `state` and the row's times, and this attempt's run start and lease
 * deadline. The registry item takes orchestration's `TaskView` shape, which
 * the row doesn't carry whole.
 */
export function timeSignalOf(task: Pick<CodingBoardTask, "state" | "updatedAt" | "completedAt" | "run" | "leaseUntil">): { view: TaskSignalView; run: TaskSignalRun } {
  return {
    view: { state: task.state, times: { updatedAt: task.updatedAt ?? null, completedAt: task.completedAt ?? null } },
    run: { startedAt: task.run?.startedAt ?? null, leaseUntil: task.leaseUntil ?? null },
  };
}

/**
 * How long this attempt ran: from its start (the run link's, so a retry times
 * itself, not the task's first start) to when the task ended. `undefined`
 * while it runs, or when either end is missing.
 */
export function attemptDurationMs(task: Pick<CodingBoardTask, "status" | "run" | "startedAt" | "completedAt">): number | undefined {
  const start = attemptStartedAt(task);
  const end = task.completedAt;
  if (taskStatus(task) === "running" || start === undefined || end == null || end < start) return undefined;
  return end - start;
}

/**
 * What a re-run sets over the task it copies: the worker it now goes to, and
 * its brief (read whole, `context`) with one line added naming the task it
 * re-runs, by title, so the old brief is kept and the link shows.
 */
export function rerunOverrides(task: Pick<CodingBoardTask, "status" | "title" | "harness">, context: string | undefined, worker: string): RefileOverrides {
  const ended = task.status === "cancelled" ? "was cancelled" : "failed";
  const on = harnessOf(task);
  const line = `This re-runs the task "${task.title}", which ${ended}${on === undefined ? "" : ` on ${on}`}.`;
  return { assignee: worker, context: context === undefined || context === "" ? line : `${context}\n\n${line}` };
}

/**
 * Your answer to what a task waits on, as the Inbox client's answer: the
 * words to a question, or a review's verdict. An accept's `words` (the note
 * on Open a PR or Retry) go with it, so a failed landing hands them on.
 */
export function inboxAnswerOf(answer: { text: string } | ReviewAnswer): InboxAnswer {
  if ("text" in answer) return { text: answer.text };
  if (answer.verdict === "revise") return { value: { verdict: "revise", words: answer.words } };
  return { value: { verdict: "accepted", ...(answer.land === undefined ? {} : { land: answer.land }), ...(answer.words === undefined ? {} : { words: answer.words }) } };
}

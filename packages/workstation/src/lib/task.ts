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
import type { ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";
import { durationText } from "@flow-state-dev/ui/components/spend.tsx";
import type { TaskSignalRun, TaskSignalView } from "@flow-state-dev/ui/components/task-signals.tsx";
import { modelLabel } from "./harness";
import { harnessName } from "./harness-name";

/**
 * A task's status in the screen's words: `cancelled` is its own ending, since a task someone
 * withdrew did not fail. A row stored under the board's older words reads by what they meant,
 * with no write to it: `completed` is done and `errored` failed. Any other status is open
 * (`in_progress` too); whether something runs on it is {@link runsNow}'s to say.
 */
export function taskStatus(task: Pick<CodingBoardTask, "status">): "running" | "done" | "failed" | "cancelled" {
  const status = task.status;
  if (status === "done" || status === "failed" || status === "cancelled") return status;
  if (status === "completed") return "done";
  if (status === "errored") return "failed";
  return "running";
}

/**
 * Its run opened pull requests and waits on them to merge or close: the
 * board's `pullRequests`, filled only while that wait is open and unanswered.
 * The panel, the card and the popup all read *Waiting on PR* from this one fact.
 */
export const waitsOnPullRequest = (task: Pick<CodingBoardTask, "status" | "pullRequests">): boolean =>
  task.status === "waiting" && task.pullRequests.length > 0;

/** What {@link runsNow} reads of a row: its status, its own lease, and the lease of work it filed. */
type RunFields = Pick<CodingBoardTask, "status" | "leaseUntil" | "filedWork">;

/** How a task stands at a moment: open ones as *waiting* (on you), *running* or *idle*, else how it ended. */
export type TaskStanding = "waiting" | "running" | "idle" | "done" | "failed" | "cancelled";

/**
 * How a task stands at `now`, the one rule every reader takes: the panel's
 * sections, a task's card in the conversation, the status line and the
 * words and colours (`taskPresentation`). An ended one says how it ended
 * ({@link taskStatus}); an open one waits on you while it holds something for
 * you, runs while something actually works on it ({@link runsNow}: its run,
 * or a run on work it filed, at any depth), and is otherwise idle: queued,
 * parked on its pull request, on filed work that is only queued or held, or
 * on a run that stopped answering. With `stale`, while the feed is behind, a
 * lease isn't read as lapsed.
 */
export function taskStanding(task: RunFields & Pick<CodingBoardTask, "asks">, now: number, { stale = false }: { stale?: boolean } = {}): TaskStanding {
  const status = taskStatus(task);
  if (status !== "running") return status;
  if (task.asks.length > 0) return "waiting";
  return runsNow(task, now, stale) ? "running" : "idle";
}

/**
 * An open task nothing will move on its own: its run stopped (its lease lapsed, or it holds none)
 * and it isn't queued, held, waiting on you or its pull request, or waiting on work it filed. The
 * board takes a retry of each of these. With `stale`, a lease isn't read as lapsed.
 */
export function isStuck(task: Parameters<typeof taskStanding>[0] & Pick<CodingBoardTask, "pullRequests" | "holds">, now: number, { stale = false }: { stale?: boolean } = {}): boolean {
  return taskStanding(task, now, { stale }) === "idle" && task.status !== "queued" && !waitsOnPullRequest(task) && (task.holds ?? []).length === 0;
}

/** The worker it was filed for; none for a task filed to nobody. */
export const workerOf = (task: Pick<CodingBoardTask, "assignee">): string => task.assignee ?? "";

/** What it waits on you for while something does: its oldest open hold, as the view read it. */
export const holdOf = (task: Pick<CodingBoardTask, "asks">) => task.asks[0];

/** Its ask's kind as the screen draws it: a question, a review, an approval, or another stop. */
export function waitsFor(task: Pick<CodingBoardTask, "asks">): "question" | "review" | "approval" | "other" | undefined {
  const kind = holdOf(task)?.ask.kind;
  return kind === undefined ? undefined : kind === "input" ? "other" : kind;
}

/** A task no run has started, waiting for your yes to start: a teammate filed it for a wider place than the folder's own. */
export const startsOnYes = (task: Pick<CodingBoardTask, "asks" | "run">): boolean => {
  const hold = holdOf(task);
  return hold !== undefined && hold.source.kind === "task" && hold.ask.kind === "approval" && task.run == null;
};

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
 * (your answer or review, its pull request), else what its own run last said
 * on the row while one holds it (`statusNote`: harness-manager's note of the
 * run's latest activity or phase, the same for every harness, or a teammate's
 * turn's own note of its tool calls), else what a run on work it filed last
 * said (`filedWork`), else *Queued* before a run claims it and *Starting…*
 * after. Plain text, one line ({@link plainLine}).
 */
export function nowLine(task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "statusNote" | "leaseUntil" | "filedWork">, now = Date.now(), stale = false): string {
  const hold = holdOf(task);
  if (hold !== undefined) {
    const kind = waitsFor(task);
    if (kind === "review") return "Waiting on your review";
    const prompt = holdPrompt(task);
    const what = kind === "question" ? "Waiting on your answer" : "Waiting on you";
    return prompt === "" ? what : `${what}: ${prompt}`;
  }
  if (waitsOnPullRequest(task)) return `Waiting on ${pullRequestNames(task.pullRequests)}`;
  const note = plainLine(task.statusNote ?? "");
  // Its own run first: a row holding a lease is the one working.
  if (task.status !== "queued" && (stale ? task.leaseUntil != null : leaseHeld(task.leaseUntil, now))) return note === "" ? "Starting…" : note;
  // Then a run on what it filed, before the row's own queue: a steered parent is queued while its work runs on.
  if (task.filedWork != null && (stale || leaseHeld(task.filedWork.leaseUntil, now))) return plainLine(task.filedWork.statusNote ?? "") || "Working on what it filed";
  if (task.status === "queued") return "Queued";
  return "Starting…";
}

/**
 * What an idle task waits on, in one line for its card, when the row says:
 * its pull request ("Waiting on PR #6606"), a run to claim it (*Queued*), the
 * work it filed, or another wait outside the board, by its prompt's first
 * sentence (a row parked before the board read its pull request as
 * `pullRequests` says "Waiting for pull request #6606 to merge or close."). `""` when nothing names it: an idle card
 * says nothing then, never what its last run was doing.
 */
export function waitsOnLine(task: Pick<CodingBoardTask, "status" | "pullRequests" | "holds">): string {
  if (waitsOnPullRequest(task)) return `Waiting on ${pullRequestNames(task.pullRequests)}`;
  if (task.status === "queued") return "Queued";
  const holds = task.holds ?? [];
  if (holds.some((hold) => hold.source.kind === "board" && hold.ask.kind === "children")) return "Waiting on work it filed";
  const external = holds.find((hold) => hold.ask.kind === "external");
  // Its prompt's first sentence: "Waiting for pull request #6606 to merge or close."
  return external === undefined ? "" : plainLine(external.ask.prompt.split(/(?<=\.)\s/)[0] ?? "");
}

/** The harness a coding task runs on, by the screen's name for it; none for a teammate's task. */
export const harnessOf = (task: Pick<CodingBoardTask, "harness">): string | undefined => (task.harness == null ? undefined : harnessName(task.harness));

/** The kind of place a task was filed to: what its card and its sheet each put in words. */
export function placeOf(to: NonNullable<CodingBoardTask["destination"]>): "current-branch" | "temp-folder" | "pull-request" | "local-branch" | "new-pull-request" {
  if (to.workIn !== "worktree") return to.workIn;
  if (to.pullRequest !== null) return "pull-request";
  return to.landOn === "local-branch" ? "local-branch" : "new-pull-request";
}

/** Where a coding task works or its commits go, for its card, until it lands somewhere; none in an app that settles neither. */
export function destinationLabel(task: Pick<CodingBoardTask, "destination" | "landed" | "status">): string | undefined {
  const to = task.destination;
  if (to == null || task.landed != null) return undefined;
  const place = placeOf(to);
  if (place === "current-branch") return "current branch";
  if (place === "temp-folder") return "temp folder";
  if (place === "pull-request") return `for #${to.pullRequest}`;
  if (place === "local-branch") return "local branch";
  // Ended with none opened (it changed nothing, or failed), the card promises none.
  return taskStatus(task) === "running" ? "new pull request" : undefined;
}

/** The model its run reported, by its name for a person (`modelLabel`), when it reported one; never guessed. */
export const modelOf = (task: Pick<CodingBoardTask, "spend">): string | undefined => (task.spend?.model == null ? undefined : modelLabel(task.spend.model));

/** When this attempt's run started: its run link's start, else the task's own (a retry keeps its first start). */
export const attemptStartedAt = (task: Pick<CodingBoardTask, "run" | "startedAt">): number | undefined => task.run?.startedAt ?? task.startedAt;

/** The later of two lease deadlines, or `null` with neither. */
const latestLease = (...leases: (number | null | undefined)[]): number | null => {
  const held = leases.filter((lease): lease is number => lease != null);
  return held.length === 0 ? null : Math.max(...held);
};

/** A lease deadline that hasn't lapsed at `now`, by the board's rule (`leaseLapsed`: lapsed at its deadline). */
const leaseHeld = (leaseUntil: number | null | undefined, now: number): boolean =>
  leaseUntil != null && !leaseLapsed({ status: "running", leaseUntil } as Parameters<typeof leaseLapsed>[0], now);

/**
 * Whether something is actually doing its work now: it is open, and a run
 * holds its lease, or a run holds the lease of work it filed, at any depth
 * (the board's `filedWork`). A task kept open, owing a turn, waiting on its
 * pull request, or parked on filed work that is only queued or held holds
 * none. With `stale`, while the feed is behind, a lease isn't read as lapsed:
 * holding one is enough, as the time signal doesn't call a run quiet then.
 */
const runsNow = (task: RunFields, now: number, stale = false): boolean => {
  if (taskStatus(task) !== "running") return false;
  const lease = latestLease(task.leaseUntil, task.filedWork?.leaseUntil);
  return stale ? lease != null : leaseHeld(lease, now);
};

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

/** It runs or waits on you ({@link taskStanding}) and this attempt started more than {@link LONG_RUNNING_MS} before `now`. A review left waiting a day is tagged too (on purpose: the tag says it has waited long, while its clock stops at the hold, `attemptRunningMs`); an idle task is not, so one parked a day on its pull request or on queued work is not. */
export function isLongRunning(task: RunFields & Pick<CodingBoardTask, "asks" | "run" | "startedAt">, now: number): boolean {
  const start = attemptStartedAt(task);
  const standing = taskStanding(task, now);
  return (standing === "running" || standing === "waiting") && start !== undefined && now - start > LONG_RUNNING_MS;
}

/**
 * A coding board row as the registry's `TaskTime` reads it: its stored
 * status and the row's times, and this attempt's run start and lease
 * deadline. The registry item takes orchestration's `TaskView` shape, which
 * the row doesn't carry whole.
 */
export function timeSignalOf(task: Pick<CodingBoardTask, "status" | "updatedAt" | "completedAt" | "run" | "leaseUntil" | "filedWork">): { view: TaskSignalView; run: TaskSignalRun } {
  // An older word for an ending reads as the ending it meant, so the signal calls it ended.
  const ended = taskStatus(task);
  return {
    view: { status: ended === "running" ? task.status : ended, times: { updatedAt: task.updatedAt ?? null, completedAt: task.completedAt ?? null } },
    // The lease of whatever works on it, its own run's or filed work's, so the signal and `runsNow` agree.
    run: { startedAt: task.run?.startedAt ?? null, leaseUntil: latestLease(task.leaseUntil, task.filedWork?.leaseUntil) },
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

/** How long this active attempt has run: from its start to `now`, stopped where its open hold opened, so a task waiting on you doesn't count up. `undefined` with no start. */
export function attemptRunningMs(task: Pick<CodingBoardTask, "asks" | "run" | "startedAt">, now: number): number | undefined {
  const start = attemptStartedAt(task);
  if (start === undefined) return undefined;
  return Math.max(0, (holdOf(task)?.openedAt ?? now) - start);
}

/**
 * What a re-run sets over the task it copies: its brief (read whole,
 * `context`) with one line added naming the task it re-runs, by title, so the
 * old brief is kept and the link shows, then the `words` typed for it, the `coder` it goes to, and where the
 * task worked and landed: filed without it, work asked for on a pull request would open another.
 */
export function rerunOverrides(task: Pick<CodingBoardTask, "status" | "title" | "harness" | "destination">, context: string | undefined, coder: string, words = ""): RefileOverrides {
  const ended = task.status === "cancelled" ? "was cancelled" : "failed";
  const on = harnessOf(task);
  const line = `This re-runs the task "${task.title}", which ${ended}${on === undefined ? "" : ` on ${on}`}.${words.trim() === "" ? "" : `\n\n${words.trim()}`}`;
  const to = task.destination;
  const input = to == null ? undefined : to.pullRequest !== null ? { pullRequest: to.pullRequest } : { workIn: to.workIn, ...(to.landOn === null ? {} : { landOn: to.landOn }) };
  return { assignee: coder, context: context === undefined || context === "" ? line : `${context}\n\n${line}`, ...(input === undefined ? {} : { input }) };
}

/**
 * Your answer to what a task waits on, as the Inbox client's answer: the
 * words to a question, a yes or a no, or a review's verdict. An accept's `words` go
 * with it, so a failed landing hands them on.
 */
export function inboxAnswerOf(answer: { text: string } | { approved: boolean } | ReviewAnswer): InboxAnswer {
  if ("approved" in answer) return { approved: answer.approved };
  if ("text" in answer) return { text: answer.text };
  if (answer.verdict === "revise") return { value: { verdict: "revise", words: answer.words } };
  return {
    value: {
      verdict: "accepted",
      ...(answer.land === undefined ? {} : { land: answer.land }),
      ...(answer.words === undefined ? {} : { words: answer.words }),
      ...(answer.close === undefined ? {} : { close: answer.close }),
    },
  };
}

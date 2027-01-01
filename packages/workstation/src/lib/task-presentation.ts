/**
 * How a task stands, in one word and one colour. A leaf the components and
 * the status line both read, so `lib/status` needn't import a component module.
 */
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { TaskSignalKind } from "@flow-state-dev/ui/components/task-signals.tsx";
import { taskStanding, taskStatus, waitsOnPullRequest, type TaskStanding } from "./task";

/** The words a task's standing has. */
export type TaskWord = "waiting on you" | "Waiting on PR" | "quiet" | "queued" | "idle" | "failed" | "running" | "done" | "cancelled";

/** A task's word, the class that colours it as text, and the classes of its pill. */
export interface TaskPresentation {
  word: TaskWord;
  tone: string;
  pill: string;
}

/**
 * How a task stands, in one word and one colour, for every place the lab
 * draws a task: its card in the teammate's panel, its card in the
 * conversation (`TaskCard`), its popup and the worker's status line. One
 * reader, so they never disagree. The colours keep their meanings: a task
 * that waits on you is the highlighter's, and only ever as a pill (its words
 * stay grey); running is blue; done is green; failed is red, as is a run that
 * stopped answering (its time signal reads *quiet*), always with its word; one parked on its pull request says so (*Waiting on PR*) inside a dashed ring;
 * any other idle one (its `standing`, which a caller that knows its feed is
 * stale passes in, else read now; *queued* when no run has claimed it yet)
 * and a cancelled one are quiet.
 */
export function taskPresentation(
  task: Pick<CodingBoardTask, "status" | "asks" | "pullRequests" | "leaseUntil" | "filedWork">,
  signal?: TaskSignalKind,
  standing: TaskStanding = taskStanding(task, Date.now()),
): TaskPresentation {
  const status = taskStatus(task);
  if (status === "running" && task.asks.length > 0) return { word: "waiting on you", tone: "text-text-2", pill: "bg-attention text-attention-foreground" };
  if (waitsOnPullRequest(task)) return { word: "Waiting on PR", tone: "text-text-2", pill: "border border-dashed border-border-strong text-text-2" };
  if (signal === "quiet") return { word: "quiet", tone: "text-danger", pill: "bg-(--redbg) text-danger" };
  // Open with nothing working on it: just waiting, so it reads as quiet as a cancelled one, never blue.
  if (standing === "idle") return { word: task.status === "queued" ? "queued" : "idle", tone: "text-text-3", pill: "bg-muted text-text-2" };
  if (status === "failed") return { word: "failed", tone: "text-destructive", pill: "bg-(--redbg) text-destructive" };
  if (status === "running") return { word: status, tone: "text-brand", pill: "bg-(--bluebg) text-brand" };
  if (status === "done") return { word: status, tone: "text-success-text", pill: "bg-success-soft text-success-text" };
  return { word: status, tone: "text-text-3", pill: "bg-muted text-text-2" };
}

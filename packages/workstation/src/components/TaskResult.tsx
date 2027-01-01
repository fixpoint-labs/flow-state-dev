/**
 * What a finished task's entry and its line in the conversation both tell of
 * it: where a coding task's work went, and what its worker wrote.
 */
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { codingBoardViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useFlowContext, useView } from "@flow-state-dev/react";
import { useAppClient } from "../app/provider";
import { landedLabel, safePullRequestUrl, teammatePullRequests } from "../lib/pull-requests";
import { PullRequestLink } from "./PullRequestLink";
import { CompactReport } from "./task-parts";
import { Loading } from "../../plugin-ui/parts";

/**
 * The conversation's pull requests' states by link, from its tasks' run
 * session records as the board carries them (kept true by each run's follow), so a finished task's entry
 * names a merge it didn't wait for. Empty outside {@link PullRequestStatesProvider}:
 * it then names the state its task's landing was stamped with.
 */
const PullRequestStates = createContext<ReadonlyMap<string, string>>(new Map());

/** The states of `tasks`' pull requests, from the board's rows, for every finished task drawn under it. */
export function PullRequestStatesProvider({ tasks = [], children }: { tasks: readonly CodingBoardTask[] | undefined; children: ReactNode }) {
  const states = useMemo(() => new Map(teammatePullRequests(tasks).flatMap((pr) => (pr.url === null ? [] : [[pr.url, pr.state] as const]))), [tasks]);
  return <PullRequestStates.Provider value={states}>{children}</PullRequestStates.Provider>;
}

/**
 * Where a finished coding task's work went: its pull request as `PR #N ·
 * state`, a link, its state the run's record's when the conversation read it
 * ({@link PullRequestStates}), else the landing's; *merged into …* or *landed
 * on …*; *no PR* when nothing landed. Nothing for a plain worker's task.
 */
export function Landed({ task }: { task: CodingBoardTask }) {
  const states = useContext(PullRequestStates);
  if (task.harness == null) return null;
  const landed = task.landed;
  if (landed == null) return <span className="shrink-0 text-xs text-text-3" data-task-landed="none">no PR</span>;
  if (landed.kind !== "pull-request") return <span className="shrink-0 text-xs text-text-2" data-task-landed={landed.kind}>{landedLabel(landed)}</span>;
  const url = landed.url === undefined ? null : safePullRequestUrl(landed.url);
  const label = landedLabel(landed, (url === null ? undefined : states.get(url)) ?? landed.state);
  return (
    <PullRequestLink url={url} className="shrink-0 text-xs font-medium text-text-2" linkClassName="text-brand underline-offset-2 hover:underline" data-task-landed="pull-request">
      {label}
    </PullRequestLink>
  );
}

/** {@link Landed} for a task known by its id, once the conversation's board is read. */
export function TaskLanded({ taskId }: { taskId: string | undefined }) {
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  // The board's list (a filed task's own read, so one watch serves both).
  const task = useView(codingBoardViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined }).value?.find((t) => t.id === taskId);
  return task === undefined ? null : <Landed task={task} />;
}

/** What a finished task's worker wrote, or why there is nothing. It reads that one task, with its answer: draw it only once it is opened. */
export function TaskReply({ taskId }: { taskId: string | undefined }) {
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  // The popup's read of this one task (`useTaskDetail`'s view and input).
  const read = useView(codingBoardViewRef(), { sessionId: sessionId ?? "", taskId: taskId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined && taskId !== undefined });
  const task = read.value?.find((t) => t.id === taskId);
  const reply = task?.detail?.answer ?? task?.error ?? undefined;
  // An answer from before this was opened can hold the result, never say that there is none.
  const unread = read.value === undefined || read.kept;
  if (reply === undefined) return unread && !read.stale ? <Loading label="Loading the result" /> : <p className="text-sm text-text-3">{unread ? "This result couldn't be loaded." : "No result was written."}</p>;
  // The answer's report when harness-manager read one (the board's `report` on the task named), else the reply as compact
  // Markdown. Only a coding task's answer is a run's report: a plain worker's task has no harness.
  return <CompactReport report={task?.detail?.answer == null || task.harness == null ? null : task.report} checks={null} answer={reply} />;
}

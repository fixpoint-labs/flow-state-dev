/**
 * The top of a task's sheet: what was asked ({@link TaskGoal}), then where a
 * coding task's work goes or went ({@link TaskPlace}), with why its place
 * refused it when it did.
 */
import { useState, type ReactNode } from "react";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { LandedOutcome, shortBranch } from "@flow-state-dev/ui/components/review-hold.tsx";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { landedLabel, safePullRequestUrl } from "../lib/pull-requests";
import { placeOf, taskStatus } from "../lib/task";
import { cn } from "../lib/utils";
import { pullRequestIn, PullRequestPanel, TaskPullRequestBadge, usePullRequestLooks, usePullRequestRecord } from "./TaskPullRequest";

/** A longer goal than this is cut to its first lines, with *Show more*. */
const LONG_GOAL = 280;

/** What the task was asked to do, whole: its first lines, the rest one press away. */
export function TaskGoal({ goal }: { goal: string }) {
  const long = goal.length > LONG_GOAL || goal.split("\n").length > 4;
  const [all, setAll] = useState(false);
  if (goal.trim() === "") return null;
  return (
    <section aria-label="What was asked" data-task-goal className="flex flex-col items-start gap-1.5 text-base [overflow-wrap:anywhere]">
      <h3 aria-hidden className="font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">
        What was asked
      </h3>
      <div className={cn("w-full", long && !all && "max-h-24 overflow-hidden mask-b-from-50%")}>
        <MarkdownText compact text={goal} />
      </div>
      {long ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="text-xs font-medium text-brand underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          {all ? "Show less" : "Show more"}
        </button>
      ) : null}
    </section>
  );
}

/** Where a task's work landed, in a sentence. One that landed on a pull request says so only until that pull request's badge does. */
function Landed({ landed }: { landed: NonNullable<CodingBoardTask["landed"]> }) {
  const url = landed.kind === "pull-request" ? safePullRequestUrl(landed.url) : null;
  const { value, stale } = usePullRequestRecord(url);
  if (url === null && landed.kind === "pull-request") {
    // The shared line links whatever address it is handed, so a pull request elsewhere is named here instead.
    return <p data-landed={landed.kind}>{landedLabel(landed, landed.state)}</p>;
  }
  const unsaid = value === undefined ? stale : value?.facts == null;
  return url === null || unsaid ? <LandedOutcome landed={landed} /> : null;
}

/**
 * Where a coding task's work is, in one line, and why its place refused it (`refusal`, `placeRefusal`). `branch` is
 * the finished run's; `pullRequests` the ones it worked on, else the ones its review named, each a badge that opens
 * its panel under the line, one at a time. A task that hasn't finished says where its work will go. Nothing for a task whose app settles no place, until it has a branch or a pull request.
 */
export function TaskPlace({
  task,
  review,
  refusal,
  branch,
  pullRequests,
  children,
}: {
  task: CodingBoardTask;
  review: ReviewDetail | undefined;
  refusal: string | null;
  branch: string | null;
  pullRequests: ReadonlyArray<{ number: number; url: string | null }>;
  /** Under the line while no panel is open: whether anything checks its pull request. */
  children?: ReactNode;
}) {
  const [opened, setOpened] = useState<string | null>(null);
  const { looks, look, said } = usePullRequestLooks();
  const to = task.destination ?? null;
  const place = to === null ? null : placeOf(to);
  const on = branch === null ? null : (
    <span title={branch} data-place-branch className="font-mono text-xs">
      {shortBranch(branch)}
    </span>
  );
  const prs = pullRequests.length > 0 ? pullRequests : (review?.pullRequests ?? []);
  let line: ReactNode = null;
  if (prs.length > 0) {
    line = (
      <>
        {prs.map((pr) => {
          const id = pullRequestIn(pr);
          return (
            <TaskPullRequestBadge
              key={id}
              pr={pr}
              open={opened === id}
              onToggle={(record) => {
                setOpened(opened === id ? null : id);
                // Opening it reads GitHub again; what's known stays up meanwhile.
                if (opened !== id) look(record);
              }}
            />
          );
        })}
        {on === null ? null : <span>from {on}</span>}
      </>
    );
  } else if (task.landed != null) line = null;
  else if (place === "temp-folder") line = <span>In a temp folder: it changes no code</span>;
  else if (place === "current-branch") line = <span>On your current branch{on === null ? "" : <>, {on}</>}</span>;
  else if (on !== null) line = <span>On the branch {on}</span>;
  else if (to !== null && taskStatus(task) === "running") {
    line = <span>{place === "pull-request" ? `Goes to PR #${to.pullRequest}` : place === "local-branch" ? "Goes to a local branch" : "Goes to a new pull request"}</span>;
  }
  if (line === null && task.landed == null && refusal === null) return null;
  const shown = prs.find((pr) => pullRequestIn(pr) === opened);
  return (
    <section
      aria-label="Where the work goes"
      data-task-place
      className={cn("flex flex-col gap-1.5 rounded-lg border bg-card px-3.5 py-2.5 text-sm [overflow-wrap:anywhere]", refusal === null ? "border-border" : "border-destructive/40")}
    >
      {refusal === null ? null : (
        <div role="alert" data-place-refusal className="flex flex-col gap-0.5">
          <p className="font-semibold text-destructive">{refusal}</p>
          {branch === null ? null : <p className="text-xs text-text-2">The work is safe on {branch}.</p>}
        </div>
      )}
      {line === null ? null : <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-text-2">{line}</div>}
      {shown === undefined ? null : <PullRequestPanel key={opened} pr={shown} looks={looks} look={look} />}
      <p role="status" className="sr-only">
        {said}
      </p>
      {task.landed == null ? null : (
        <div className="text-text-2">
          <Landed landed={task.landed} />
        </div>
      )}
      {shown === undefined ? children : null}
    </section>
  );
}

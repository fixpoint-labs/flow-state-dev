/**
 * A teammate panel's *Pull Requests* tab: the pull requests its tasks' runs
 * opened (`lib/pull-requests`), in two collapsible sections, *Open* (open at
 * first) then *Merged or closed* (closed at first), each headed by its count
 * and showing ten pull requests, then *Load more* for the next ten. Each
 * links to the pull request on GitHub (plain text when its link isn't a
 * github.com address), gives its state as its run last saw it, and names its
 * task, which opens in the task popup.
 */
import { Fragment, useState } from "react";
import { ChevronRightIcon, GitMergeIcon, GitPullRequestArrowIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon } from "lucide-react";
import { isOpenPullRequest, type TeammatePullRequest } from "../lib/pull-requests";
import { cn } from "../lib/utils";
import type { Popup } from "./Popups";
import { TaskAnchor } from "./task-anchors";

/** Each state's icon and colour; an unknown state draws as open. */
const STATES: Record<string, { icon: typeof GitMergeIcon; tone: string }> = {
  open: { icon: GitPullRequestArrowIcon, tone: "text-success-text" },
  draft: { icon: GitPullRequestDraftIcon, tone: "text-text-3" },
  merged: { icon: GitMergeIcon, tone: "text-brand" },
  closed: { icon: GitPullRequestClosedIcon, tone: "text-destructive" },
};

/** How many pull requests a section shows at first, and how many more each *Load more* adds. */
const PAGE = 10;

/** The tab's content: `rows` in their two sections, or the empty line; nothing until the first read settles. */
export function PullRequestsList({ rows, sessionId, onOpen }: { rows: readonly TeammatePullRequest[] | undefined; sessionId: string; onOpen: (popup: Popup) => void }) {
  if (rows === undefined) return null;
  if (rows.length === 0) return <p className="text-xs text-text-3">No pull requests yet.</p>;
  const section = (id: string, label: string, heading: string, startsOpen: boolean, list: readonly TeammatePullRequest[]) =>
    list.length === 0 ? null : <PullRequestSection id={id} label={label} heading={heading} startsOpen={startsOpen} list={list} sessionId={sessionId} onOpen={onOpen} />;
  return (
    <div className="flex flex-col gap-4">
      {section("open", "Open pull requests", "Open", true, rows.filter(isOpenPullRequest))}
      {section("ended", "Merged or closed pull requests", "Merged or closed", false, rows.filter((r) => !isOpenPullRequest(r)))}
    </div>
  );
}

/** One section: its heading toggles it, and it shows {@link PAGE} more on each *Load more*. */
function PullRequestSection({ id, label, heading, startsOpen, list, sessionId, onOpen }: {
  id: string;
  label: string;
  heading: string;
  startsOpen: boolean;
  list: readonly TeammatePullRequest[];
  sessionId: string;
  onOpen: (popup: Popup) => void;
}) {
  const [open, setOpen] = useState(startsOpen);
  const [shown, setShown] = useState(PAGE);
  return (
    <section aria-labelledby={`pull-requests-${id}`} className="flex flex-col gap-2">
      <button
        type="button"
        id={`pull-requests-${id}`}
        aria-expanded={open}
        aria-controls={`pull-requests-${id}-list`}
        onClick={() => setOpen((was) => !was)}
        className="flex w-fit items-center gap-1.5 rounded-sm text-xs font-medium text-text-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChevronRightIcon aria-hidden className={cn("size-3.5 shrink-0 transition-transform", open && "rotate-90")} />
        {heading}
        <span className="font-mono font-normal text-text-3 tabular-nums">{list.length}</span>
      </button>
      {open ? (
        <>
          <ul id={`pull-requests-${id}-list`} aria-label={label} className="flex flex-col gap-2">
            {list.slice(0, shown).map((pr) => (
              <Fragment key={`${pr.repository ?? ""}#${pr.number}`}>
                <TaskAnchor sessionId={sessionId} taskId={pr.task.id} />
                <PullRequestRow pr={pr} onTask={() => onOpen({ kind: "task", sessionId, taskId: pr.task.id })} />
              </Fragment>
            ))}
          </ul>
          {list.length > shown ? (
            <button type="button" onClick={() => setShown((n) => n + PAGE)} className="self-start text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline">
              Load more
            </button>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function PullRequestRow({ pr, onTask }: { pr: TeammatePullRequest; onTask: () => void }) {
  const look = STATES[pr.state] ?? STATES.open!;
  const Icon = look.icon;
  const heading = (
    <>
      <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", look.tone)} />
      <span className="min-w-0">
        <span className="font-mono text-text-3">#{pr.number}</span> <span className="line-clamp-2 inline">{pr.title ?? pr.repository ?? "Pull request"}</span>
      </span>
    </>
  );
  return (
    <li data-pull-request={pr.number} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs shadow-(--shadow-card)">
      {pr.url === null ? (
        <span className="flex items-start gap-2 text-sm leading-snug font-medium">{heading}</span>
      ) : (
        <a href={pr.url} target="_blank" rel="noreferrer" className="flex items-start gap-2 text-sm leading-snug font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring">
          {heading}
        </a>
      )}
      <span className="flex min-w-0 items-center gap-2 text-text-3">
        <span data-pr-state className={cn("shrink-0", look.tone)}>
          {pr.state}
        </span>
        {pr.repository === null ? null : <span className="min-w-0 truncate font-mono">{pr.repository}</span>}
        {/* The CI badge goes here, once the checks are read. */}
      </span>
      <button
        type="button"
        onClick={onTask}
        title="Open its task"
        className="w-fit max-w-full truncate text-left text-text-2 underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
      >
        {pr.task.title}
      </button>
    </li>
  );
}

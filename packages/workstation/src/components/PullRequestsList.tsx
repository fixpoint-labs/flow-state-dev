/**
 * A teammate panel's *Pull Requests* tab: the pull requests its tasks' runs
 * opened (`lib/pull-requests`), in two collapsible sections, *Open* (open at
 * first) then *Merged or closed* (closed at first), each headed by its count,
 * each kept open or closed per teammate as the Tasks sections are. A section
 * shows ten pull requests, then *Load more* adds the next ten: unlike the Tasks
 * sections' *Show N more*, which reveals the rest at once, because a teammate's
 * pull requests only grow, and ten at a time is what was asked for. Each
 * links to the pull request on GitHub (plain text when its link isn't a
 * github.com address), gives its state as its shared record has it, and names its
 * task, which opens in the task popup. *Refresh* reads every one still open
 * again from GitHub, for a merge or close the server missed. {@link PullRequestBadge}
 * draws one on a task card.
 */
import { Fragment, useEffect, useRef, useState } from "react";
import { GitMergeIcon, GitPullRequestArrowIcon, GitPullRequestClosedIcon, GitPullRequestDraftIcon, RefreshCwIcon } from "lucide-react";
import { errorText } from "@flow-state-dev/core/helpers";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { FOLLOW_ACTION, lookAtWorkItem, WORK_ITEM_FLOW } from "@flow-state-dev/work-items/browser";
import { useRun } from "../../plugin-ui/data";
import { useAppClient } from "../app";
import { isOpenPullRequest, openRecordKeys, usePullRequestRecords, type TeammatePullRequest } from "../lib/pull-requests";
import { useOpenSections } from "../lib/task-sections";
import { cn } from "../lib/utils";
import { PanelSection, panelSectionListId } from "./PanelSection";
import type { Popup } from "./Popups";
import { PullRequestLink } from "./PullRequestLink";
import { TaskAnchor } from "./task-anchors";

/** Each state's icon and colour; an unknown state draws as open. */
export const PULL_REQUEST_LOOKS = {
  open: { icon: GitPullRequestArrowIcon, tone: "text-success-text" },
  draft: { icon: GitPullRequestDraftIcon, tone: "text-text-3" },
  merged: { icon: GitMergeIcon, tone: "text-brand" },
  closed: { icon: GitPullRequestClosedIcon, tone: "text-destructive" },
} satisfies Record<string, { icon: typeof GitMergeIcon; tone: string }>;

/** The two sections, and whether each starts open. */
const SECTION_DEFAULTS = { open: true, ended: false } as const;

/** The tab's content: `rows` in their two sections, or the empty line; nothing until the first read settles. */
export function PullRequestsList({ rows, tasks, workerId, sessionId, onOpen }: {
  rows: readonly TeammatePullRequest[] | undefined;
  /** The tasks they're from. */
  tasks: readonly CodingBoardTask[];
  /** The teammate whose panel this is: each section's open state is kept for it. */
  workerId: string;
  sessionId: string;
  onOpen: (popup: Popup) => void;
}) {
  // Kept apart from the Tasks sections' state: that hook writes back only the ids its own instance holds.
  const [isOpen, toggle] = useOpenSections(`${workerId}/pull-requests`, SECTION_DEFAULTS);
  const { refresh, refreshing, failure } = usePullRequestsRefresh(tasks);
  if (rows === undefined) return null;
  if (rows.length === 0) return <p className="text-xs text-text-3">No pull requests yet.</p>;
  const section = (id: keyof typeof SECTION_DEFAULTS, label: string, heading: string, list: readonly TeammatePullRequest[]) =>
    list.length === 0 ? null : (
      <PanelSection id={`pull-requests-${id}`} label={heading} count={list.length} open={isOpen(id)} onToggle={() => toggle(id)}>
        <PagedPullRequests id={`pull-requests-${id}`} label={label} list={list} sessionId={sessionId} onOpen={onOpen} />
      </PanelSection>
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={refresh}
          disabled={refreshing}
          title="Check each open pull request on GitHub again"
          className="flex items-center gap-1.5 rounded-md border border-border-strong px-2 py-0.5 text-xs text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-60"
        >
          <RefreshCwIcon aria-hidden className={cn("size-3", refreshing && "animate-spin")} />
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
        {failure === undefined ? null : (
          <p role="alert" className="text-xs text-destructive">
            Couldn't refresh: {failure}
          </p>
        )}
      </div>
      {section("open", "Open pull requests", "Open", rows.filter(isOpenPullRequest))}
      {section("ended", "Merged or closed pull requests", "Merged or closed", rows.filter((r) => !isOpenPullRequest(r)))}
    </div>
  );
}

/**
 * *Refresh*: `refresh()` reads each open pull request again from GitHub, `refreshing` while it
 * runs, and `failure` when one couldn't be read. As the list opens, one still open that has no shared
 * record yet, from before there were any, gets one, which reads it too.
 */
function usePullRequestsRefresh(tasks: readonly CodingBoardTask[]): { refresh: () => void; refreshing: boolean; failure: string | undefined } {
  const { client } = useAppClient();
  const records = usePullRequestRecords(tasks);
  const run = useRun(WORK_ITEM_FLOW);
  const [refreshing, setRefreshing] = useState(false);
  const [failure, setFailure] = useState<string>();
  const followed = useRef(new Set<string>());
  const keys = openRecordKeys(tasks);
  const missing = records === undefined ? "" : keys.filter((key) => !records.some((record) => record.key === key)).join("\n");
  // Opening the tab is what makes a missing record, and nothing the user does: so an effect sends it, once for each.
  useEffect(() => {
    for (const key of missing.split("\n").filter((each) => each !== "" && !followed.current.has(each))) {
      followed.current.add(key);
      run<{ refused?: string }>(FOLLOW_ACTION, { type: "pull-request", key })
        .then(({ refused }) => refused !== undefined && setFailure(refused))
        .catch((error: unknown) => setFailure(errorText(error)));
    }
  }, [missing, run]);
  const refresh = () => {
    setRefreshing(true);
    setFailure(undefined);
    Promise.all(keys.map((key) => lookAtWorkItem(client, { type: "pull-request", key })))
      .then((read) => setFailure(read.find((item) => item?.lookFailed != null)?.lookFailed?.why))
      .catch((error: unknown) => setFailure(errorText(error)))
      .finally(() => setRefreshing(false));
  };
  return { refresh, refreshing, failure };
}

/** How many pull requests a section shows at first, and how many more each *Load more* adds. */
const PAGE = 10;

/** A section's list: its first {@link PAGE}, then {@link PAGE} more on each *Load more*. */
function PagedPullRequests({ id, label, list, sessionId, onOpen }: { id: string; label: string; list: readonly TeammatePullRequest[]; sessionId: string; onOpen: (popup: Popup) => void }) {
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <ul id={panelSectionListId(id)} aria-label={label} className="flex flex-col gap-2">
        {list.slice(0, shown).map((pr) => (
          <Fragment key={`${pr.repository ?? ""}#${pr.number}`}>
            <TaskAnchor sessionId={sessionId} taskId={pr.task.id} />
            <PullRequestRow pr={pr} onTask={() => onOpen({ kind: "task", sessionId, taskId: pr.task.id })} />
          </Fragment>
        ))}
      </ul>
      {list.length > shown ? (
        <button type="button" aria-label={`Load more ${label.toLowerCase()}`} onClick={() => setShown((n) => n + PAGE)} className="self-start text-xs text-text-3 underline-offset-2 hover:text-foreground hover:underline">
          Load more
        </button>
      ) : null}
    </>
  );
}

function PullRequestRow({ pr, onTask }: { pr: TeammatePullRequest; onTask: () => void }) {
  const look = PULL_REQUEST_LOOKS[pr.state as keyof typeof PULL_REQUEST_LOOKS] ?? PULL_REQUEST_LOOKS.open;
  const Icon = look.icon;
  return (
    <li data-pull-request={pr.number} className="flex flex-col gap-1.5 rounded-lg border border-border bg-card px-3 py-2.5 text-xs shadow-(--shadow-card)">
      <PullRequestLink url={pr.url} className="flex items-start gap-2 text-sm leading-snug font-medium" linkClassName="hover:underline focus-visible:outline-2 focus-visible:outline-ring">
        <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", look.tone)} />
        <span className="min-w-0">
          <span className="font-mono text-text-3">#{pr.number}</span> <span className="line-clamp-2 inline">{pr.title ?? pr.repository ?? "Pull request"}</span>
        </span>
      </PullRequestLink>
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

/** A task card's badge for one of its open pull requests: `#N`, linking to it when its link is a GitHub one. */
export function PullRequestBadge({ pr }: { pr: TeammatePullRequest }) {
  const name = `Pull request #${pr.number}`;
  return (
    <PullRequestLink
      url={pr.url}
      aria-label={name}
      title={pr.title ?? name}
      className="shrink-0 rounded-full bg-muted px-1.5 font-mono text-xs leading-4 text-text-2"
      linkClassName="hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
    >
      #{pr.number}
    </PullRequestLink>
  );
}

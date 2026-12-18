import { isSendKey, useDraftSend, useJumpToLatest, useSubmit } from "@flow-state-dev/react";
import { useMemo, type FormEvent, type KeyboardEvent } from "react";
import { waitsForRelease } from "@flow-state-dev/orchestration/tasks";
import { pullRequestLinks, useApp, useTaskWork, type CodingBoardTask } from "../app";
import { useLines, WorkLines } from "./lines";
import { LoadEarlier } from "./LoadEarlier";
import { ReviewCard } from "./ReviewCard";
import { AcceptButtons, useReviewAccept } from "./ReviewAccept";
import { LandedOutcome } from "@flow-state-dev/ui/components/review-hold.tsx";
import { SessionOverlay } from "@flow-state-dev/ui/components/session-overlay.tsx";
import { StreamingIndicator } from "@flow-state-dev/ui/components/streaming-indicator.tsx";
import { ErrorBody } from "@flow-state-dev/ui/components/error.tsx";
import { Spend } from "@flow-state-dev/ui/components/spend.tsx";
import { TaskActions } from "@flow-state-dev/ui/components/task-actions.tsx";
import { workingStatus } from "@flow-state-dev/ui/components/working-status.ts";
import { HarnessTag, PULL_REQUEST_HINT, PullRequestOpen, statusColumn, statusLine, ThreadIcon, waitsOnPullRequest } from "./ThreadStatus";

/**
 * One task, as a sheet over the main thread, the same flyout session mode's
 * background tasks open in. Its work reads the task's run session. You can
 * talk inside a task (spec D3): your line is a steer on it, and answers its
 * open question when it has one. When it is ready for review, the accept
 * lands it and *Request changes* sends your words back. Under the header,
 * the task's action row: Cancel and Release while it is open, Retry once it
 * failed or was cancelled, and Pin beside them. It has no Steer box, since the
 * composer steers. A task waiting on its pull request says *PR open · #7*,
 * with the link, and keeps its composer: your line wakes it to read the pull
 * request again. A failed task's error shows as an error. A finished task's
 * composer is off. Cmd+Enter (Ctrl+Enter) does what the box's main button
 * does: answer or send, or request changes when it is ready for review. Plain
 * Enter is a new line. When it is ready for review, the accept offers the ways
 * the review lists its work can land, *Open a PR* and *Merge locally*, or a plain
 * *Resolve* when none is listed. Where the work landed shows under the header.
 */
export function ThreadView({
  sessionId,
  task,
  pinned,
  dismissed = false,
  onClose,
}: {
  sessionId: string;
  task: CodingBoardTask;
  pinned: boolean;
  /** You dismissed this failed attempt: it no longer waits on you. */
  dismissed?: boolean;
  onClose: () => void;
}) {
  const lab = useApp();
  const work = useTaskWork(task);
  const lines = useLines(work?.items);
  const { text, setText, sending, failure, submit } = useDraftSend("claude-code-style:task-draft", task.id);
  // The board keys this view by task, so a change of task remounts it and the feed starts over.
  const feed = useJumpToLatest();
  const column = statusColumn(task);
  // The question it waits on you for, if its first open ask is one and not a review.
  const prompt = task.asks[0]?.ask.kind === "review" ? undefined : task.asks[0]?.ask.prompt;
  const question = prompt === undefined ? undefined : { prompt };
  const words = text.trim();
  const finished = task.status === "done" || task.status === "cancelled" || task.status === "failed";

  // Accept and a send share the composer: nothing else goes while one is on its way.
  const accept = useReviewAccept(sessionId, task, work);
  const pin = useSubmit(() => (pinned ? lab.unpin(task.id) : lab.pin(task.id)));
  const dismiss = useSubmit(() => lab.dismiss(task));
  const actions = useMemo(() => lab.taskActions(sessionId), [lab, sessionId]);
  // The composer holds while a send or an accept is on its way. Readiness gates only the review's own buttons: a working thread still takes a steer or an answer.
  const held = sending || accept.waiting;

  // Your words stay in the box until they land; a failed send says why, with Retry.
  const say = (event?: FormEvent) => {
    event?.preventDefault();
    if (accept.waiting) return;
    void submit((line) => {
      feed.sent();
      return lab.sayInThread(sessionId, task, line);
    });
  };
  const requestChanges = () => {
    if (accept.waiting) return;
    void submit((line) => {
      feed.sent();
      return lab.requestChanges(sessionId, task, line, work?.reviewStop);
    });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!isSendKey(event)) return;
    event.preventDefault();
    if (column === "review") requestChanges();
    else say();
  };

  return (
    <SessionOverlay
      variant="sheet"
      label={`Task: ${task.title}`}
      feed={feed}
      onClose={onClose}
      title={
        <span className="flex min-w-0 items-center gap-2">
          <ThreadIcon task={task} />
          <span className="truncate">{task.title}</span>
          <HarnessTag task={task} />
        </span>
      }
      meta={<Spend spend={task.spend} split />}
      toolbar={
        <>
          {/* No Steer box: the composer below steers the task. */}
          <TaskActions key={task.id} id={task.id} status={task.status} held={waitsForRelease(task)} actions={actions} />
          {/* A failure waits on you until you retry it or dismiss it. */}
          {task.status === "failed" && !dismissed ? (
            <button
              type="button"
              disabled={dismiss.busy}
              onClick={() => void dismiss.submit(undefined)}
              className="rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent disabled:opacity-40"
            >
              {dismiss.busy ? "Dismissing…" : "Dismiss"}
            </button>
          ) : null}
          <button
            type="button"
            aria-pressed={pinned}
            disabled={pin.busy}
            onClick={() => void pin.submit(undefined)}
            className="ml-auto rounded-md border border-border px-2 py-1 text-xs transition-colors hover:bg-accent disabled:opacity-40"
          >
            {pinned ? "Unpin" : "Pin"}
          </button>
        </>
      }
      footer={
        <div className="flex flex-col gap-2">
          {question ? (
            <div role="note" className="max-h-40 overflow-y-auto rounded-md border border-attention/40 bg-attention/10 px-3 py-2 text-sm [overflow-wrap:anywhere]">
              <span className="font-semibold">Waiting on you</span> · {question.prompt}
            </div>
          ) : null}
          {waitsOnPullRequest(task) ? (
            <p role="note" data-testid="pull-request-hint" className="text-xs text-muted-foreground">
              {PULL_REQUEST_HINT}
            </p>
          ) : null}
          {finished ? (
            <p role="note" className="text-xs text-muted-foreground">
              This task is finished.
            </p>
          ) : (
            <form onSubmit={say}>
              <textarea
                aria-label="Message this task"
                rows={2}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={onKeyDown}
                placeholder={question ? "Answer the task…" : column === "review" ? "What should change…" : "Say something in this task…"}
                className="block w-full resize-none rounded-lg border border-border/60 bg-card px-3 py-2 text-base outline-none focus:border-ring"
              />
              {failure !== undefined ? (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  Not sent: {failure} ·{" "}
                  <button type="button" className="underline" onClick={() => (column === "review" ? requestChanges() : say())}>
                    Retry
                  </button>
                </p>
              ) : null}
              {accept.error === undefined ? null : (
                <p role="alert" className="mt-1 text-xs text-destructive">
                  Couldn't resolve: {accept.error}
                </p>
              )}
              <div className="mt-2 flex justify-end gap-1.5">
                {column === "review" ? (
                  <>
                    <AcceptButtons lands={accept.lands} failed={accept.failed} openPullRequest={accept.openPullRequest} disabled={held || !accept.ready} busy={accept.waiting} onAccept={accept.accept} />
                    <button type="button" disabled={!words || held || !accept.ready} onClick={requestChanges} className="rounded-md border border-border px-2 py-1 text-xs disabled:opacity-40">
                      Request changes
                    </button>
                  </>
                ) : (
                  <button type="submit" disabled={!words || held} className="rounded-md bg-primary px-2 py-1 text-xs font-semibold text-primary-foreground disabled:opacity-40">
                    {question ? "Answer" : "Send"}
                  </button>
                )}
              </div>
            </form>
          )}
        </div>
      }
    >
      {dismiss.error === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          Couldn't dismiss: {dismiss.error}
        </p>
      )}
      {pin.error === undefined ? null : (
        <p role="alert" className="text-xs text-destructive">
          Couldn't {pinned ? "unpin" : "pin"}: {pin.error}
        </p>
      )}
      {task.status === "failed" && task.error != null ? (
        <div role="alert" className="flex flex-col gap-1 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive [overflow-wrap:anywhere]">
          <ErrorBody message={task.error} />
        </div>
      ) : null}
      {/* Ready for review is said once, by its card at the end of the feed; a failure's reason, by the alert above. */}
      {column === "review" || (task.status === "failed" && task.error != null) ? null : waitsOnPullRequest(task) ? (
        <PullRequestOpen pullRequests={pullRequestLinks(task, work)} className="block" />
      ) : (
        <div className="truncate text-xs text-muted-foreground" title={statusLine(task)}>{statusLine(task)}</div>
      )}
      {task.landed == null ? null : <LandedOutcome landed={task.landed} />}
      <LoadEarlier load={work?.loadEarlier} />
      <WorkLines lines={lines} mine={feed.mine} />
      {/* Ready for review closes the feed, in the one scroll area, so a long review reads like the rest of it. The accept and the request for changes stay under it. */}
      {column === "review" ? <ReviewCard task={task} review={work?.review} /> : null}
      {/* The live line: what it is doing now, else "Working...", and for how long. A task waiting on you isn't working. */}
      {task.status === "running" && task.asks.length === 0 && !waitsOnPullRequest(task) ? (
        <StreamingIndicator message={workingStatus({ ...work?.working, note: task.statusNote })} since={task.startedAt} />
      ) : null}
    </SessionOverlay>
  );
}

/**
 * What a task waits on you for, as a card in the conversation. A question is
 * the whole question, Markdown drawn compact, and takes a reply. A run's review
 * is one line, like a collapsed task card: `Review: <title>`, the needs-you dot,
 * and under it the pull request the work is on with its state and the checks
 * counted, read from the run's review stop by harness-manager's `reviewDetail`,
 * never from the hold's prompt. Its actions are View PR (a new tab) and Open
 * review, the task's popup, where the review is read and answered: the summary,
 * What changed, the checks, the screens, the note with Done or Request changes,
 * and Close. The card reads the hold the board's task holds (the coding board
 * view's `asks`, the one Inbox reads) and answers through the Inbox client
 * (`useTaskActions`), so an answer from here, the popup or Inbox clears it
 * everywhere. Answered here, it keeps one line saying what you answered.
 */
import { Fragment, useState } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import type { OutputItem } from "@flow-state-dev/core/items";
import { latestReviewStop, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { useSessionFeed } from "@flow-state-dev/react";
import { useAppClient, useTaskActions } from "../app";
import { pullRequestLabel } from "../lib/pull-requests";
import { historyRead, ownItems } from "../lib/task-rounds";
import { cn } from "../lib/utils";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { reportCheckLines } from "@flow-state-dev/ui/components/run-report.tsx";
import { TerminalIcon } from "./TaskCard";
import { AttentionDot } from "./TeammatePanel";
import { checkCounts, ReviewNote } from "./TaskReview";

/** The one item type a card reads of a run session: its review stops. */
const REVIEW_STOPS = ["suspension"];

/** A button on the card. */
const BUTTON =
  "h-8 rounded-md border border-border-strong px-3 text-xs font-semibold hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring";
/** The card's main button. */
const PRIMARY = cn(BUTTON, "border-transparent bg-primary text-primary-foreground hover:bg-primary hover:opacity-90");

/**
 * One hold of a task, open or answered here. `answered` is what you answered
 * from this card: the card then shows only that line. `onAnswered` is called
 * with that line once an answer went through.
 */
export function WaitingCard({
  task,
  hold,
  sessionId,
  who,
  answered,
  onAnswered,
  onOpen,
}: {
  task: CodingBoardTask;
  /** The open hold, as the board read it; absent once it is answered. */
  hold: InboxHold | undefined;
  /** The conversation whose board holds the task. */
  sessionId: string;
  /** Who waits on you, as the card names it: the teammate, or the coding task. */
  who: string;
  answered: string | undefined;
  onAnswered: (line: string) => void;
  /** Open the task's popup: its steps, its whole run, and a review's ways to land. */
  onOpen: () => void;
}) {
  const kind = hold === undefined ? undefined : hold.ask.kind;
  if (answered === undefined && kind === "review") return <ReviewLine task={task} onOpen={onOpen} />;
  const title = `${who} asks`;
  return (
    <section aria-label="Asks you" data-waiting={answered === undefined ? "open" : "answered"} className="flex flex-col gap-2 rounded-lg border border-border bg-card px-3.5 py-3 text-base shadow-(--shadow-card)">
      {answered !== undefined ? (
        <p className="truncate text-xs text-muted-foreground" title={answered}>
          You answered: {answered}
        </p>
      ) : hold === undefined ? null : (
        <>
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground">Needs you</span>
            <span className="min-w-0 flex-1 truncate font-semibold" title={title}>
              {title}
            </span>
          </div>
          <MarkdownText compact text={hold.ask.prompt} />
          {hold.unanswerable !== null ? (
            <p className="text-xs text-muted-foreground">{hold.unanswerable}</p>
          ) : kind === "question" ? (
            <Answer task={task} holdId={hold.id} sessionId={sessionId} onAnswered={onAnswered} />
          ) : (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="flex-1">Teammates can't answer this kind of wait yet.</span>
              <button type="button" onClick={onOpen} className={BUTTON}>
                Open task
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}

/**
 * A review on the card, as one line like a collapsed task card: the terminal tile, the needs-you dot (as the
 * task panel's), `Review: <title>`, and under it, read from the run's latest review stop, the pull request with
 * its state and the checks counted, a failure first in its colour. Its actions are View PR (the pull request,
 * in a new tab) and Open review. The review itself (the summary, What changed, the checks, the screens, the note,
 * Done and Request changes, Close) is the popup's. Until the run's history is read the meta line holds a
 * placeholder, never the hold's prompt. The card follows only its run's stops, not its whole feed.
 */
function ReviewLine({ task, onOpen }: { task: CodingBoardTask; onOpen: () => void }) {
  const { client } = useAppClient();
  const stops = useSessionFeed(task.run?.sessionId ?? null, { client, itemTypes: REVIEW_STOPS });
  const requests = task.requests ?? (task.run?.requestId === undefined ? [] : [task.run.requestId]);
  const review = latestReviewStop(ownItems((stops?.items ?? []) as readonly OutputItem[], requests))?.review ?? undefined;
  const pr = review?.pullRequest ?? review?.openPullRequest ?? null;
  const title = `Review: ${task.title}`;
  const meta = [
    ...(pr === null ? [] : [<span key="pr" data-review-pull-request>{pullRequestLabel(pr.number, review?.pullRequest?.state)}</span>]),
    ...(review === undefined ? [] : checkCounts(reportCheckLines(review.report ?? null, review.checks)).map(([state, part]) => (
      <span key={state} data-review-checks={state} {...(state === "failed" ? { className: "font-semibold text-destructive" } : {})}>
        {part}
      </span>
    ))),
  ];
  return (
    <section aria-label="Asks you" data-waiting="open" data-review-line className="flex w-full items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-sm shadow-(--shadow-card)">
      <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-md border border-border bg-background text-text-2">
        <TerminalIcon />
      </span>
      <span data-hold-ask className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <AttentionDot />
          <span className="truncate font-medium text-foreground" title={title}>
            {title}
          </span>
        </span>
        {review === undefined && !historyRead(stops) ? (
          <span data-review-loading role="status" aria-label="Loading the review" className="h-3 w-40 animate-pulse rounded bg-muted" />
        ) : meta.length === 0 ? null : (
          <span className="flex min-w-0 items-center gap-1.5 truncate font-mono text-xs text-text-3">
            {meta.map((part, i) => (
              <Fragment key={part.key}>
                {i === 0 ? null : <span aria-hidden>·</span>}
                {part}
              </Fragment>
            ))}
          </span>
        )}
      </span>
      {pr === null ? null : (
        <a href={pr.url} target="_blank" rel="noreferrer" className={cn(BUTTON, "inline-flex shrink-0 items-center gap-0.5 leading-8")}>
          View PR
          <ArrowUpRightIcon aria-hidden className="size-3" />
        </a>
      )}
      <button type="button" onClick={onOpen} className={cn(PRIMARY, "shrink-0")}>
        Open review
      </button>
    </section>
  );
}

/** A question's reply on the card: the note the popup's foot draws ({@link ReviewNote}); its words go back as the reply. */
function Answer({ task, holdId, sessionId, onAnswered }: { task: CodingBoardTask; holdId: string; sessionId: string; onAnswered: (line: string) => void }) {
  const actions = useTaskActions(sessionId);
  const [words, setWords] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (text: string) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await actions.answer(task, { text }, holdId);
      onAnswered(text);
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : String(failed));
    } finally {
      setPending(false);
    }
  };
  return (
    <ReviewNote
      words={words}
      setWords={setWords}
      suggestions={[]}
      pending={pending}
      error={error}
      done={null}
      send={{ label: "Send reply", words: (text) => void send(text) }}
      actionClass={PRIMARY}
      label="Your reply"
    />
  );
}

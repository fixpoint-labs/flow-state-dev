/**
 * What a task waits on you for, as a card in the conversation: the whole
 * question, Markdown drawn compact, or for a run's review what you need to
 * decide on, read from the run's review stop by harness-manager's
 * `reviewDetail`, never from the hold's prompt, as a receipt: a headline, the
 * pull request the work is on with its state, the run's summary, What changed
 * folded past five lines, the first screen the run changed before and after
 * ("+N more" when more did), and the checks as one count line. Worth knowing, the
 * files and the original request stay in the popup's review. A question
 * takes a reply. A review ends in the review note the popup's foot draws: its
 * words go back as Request changes, and while it is empty and nothing is left
 * to land (the pull request already holds the work, or the host offers no
 * way), its action is Done, as the popup's Done. Open review opens the task's
 * popup, where its verdict, checks and ways to land are. The card reads the
 * hold the board's task holds (the coding board view's `asks`, the one Inbox
 * reads) and answers through the Inbox client (`useTaskActions`), so an answer
 * from here, the popup or Inbox clears it everywhere. Answered here, it keeps
 * one line saying what you answered.
 */
import { Fragment, useMemo, useState } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import type { OutputItem } from "@flow-state-dev/core/items";
import { latestReviewStop, type CodingBoardTask, type ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { useSessionFeed } from "@flow-state-dev/react";
import { useAppClient, useTaskActions } from "../app";
import { pullRequestLabel } from "../lib/pull-requests";
import { REVIEW_HEADLINE } from "../lib/task";
import { historyRead, ownItems } from "../lib/task-rounds";
import { cn } from "../lib/utils";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { ReportChanged, ReportCheckList, reportCheckLines, ReportLead, type ReportCheckLine } from "@flow-state-dev/ui/components/run-report.tsx";
import { RunScreenshots } from "@flow-state-dev/ui/components/run-screenshots.tsx";
import { imageReader } from "../lib/files";
import { checkCounts, CompactReport, Fold, landHint, ReviewNote, reviewChoices } from "./TaskReview";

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
  const title = kind === "review" ? `Review: ${task.title}` : `${who} asks`;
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
          {kind === "review" ? (
            <NeedsYouReview task={task} prompt={hold.ask.prompt} holdId={hold.id} unanswerable={hold.unanswerable} sessionId={sessionId} onAnswered={onAnswered} onOpen={onOpen} />
          ) : (
            <>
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
        </>
      )}
    </section>
  );
}

/**
 * A review on the card: the headline, then from the run's latest review stop its receipt
 * ({@link ReviewAtAGlance}); then the answers
 * ({@link Answer}). A hold whose run has no review to read shows its prompt, whole. The card
 * follows only its run's stops, not its whole feed (the popup's `useTaskWork`).
 */
function NeedsYouReview({
  task,
  prompt,
  holdId,
  unanswerable,
  sessionId,
  onAnswered,
  onOpen,
}: {
  task: CodingBoardTask;
  prompt: string;
  holdId: string;
  unanswerable: string | null;
  sessionId: string;
  onAnswered: (line: string) => void;
  onOpen: () => void;
}) {
  const { client } = useAppClient();
  const stops = useSessionFeed(task.run?.sessionId ?? null, { client, itemTypes: REVIEW_STOPS });
  const requests = task.requests ?? (task.run?.requestId === undefined ? [] : [task.run.requestId]);
  const review = latestReviewStop(ownItems((stops?.items ?? []) as readonly OutputItem[], requests))?.review ?? undefined;
  return (
    <>
      <div data-hold-ask className="flex flex-col gap-2">
        <p data-hold-headline className="text-base font-medium text-foreground">
          {REVIEW_HEADLINE}
        </p>
        {/* Until the run's history is read, "no review" isn't known: a placeholder holds its place, never the hold's prompt. */}
        {review !== undefined ? (
          <ReviewAtAGlance review={review} />
        ) : historyRead(stops) ? (
          <MarkdownText compact text={prompt} />
        ) : (
          <div data-review-loading role="status" aria-label="Loading the review" className="flex flex-col gap-2">
            <div className="h-3 w-5/6 animate-pulse rounded bg-muted" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-muted" />
          </div>
        )}
      </div>
      {unanswerable !== null ? (
        <p className="text-xs text-muted-foreground">{unanswerable}</p>
      ) : (
        <Answer task={task} holdId={holdId} sessionId={sessionId} onAnswered={onAnswered} review={{ detail: review, onOpen }} />
      )}
    </>
  );
}

/**
 * A review as a receipt: the pull request the work is on with its state, the run's summary, What changed
 * (compact, folded past five lines), the first changed screen before and after, and the checks as one count
 * line that opens to their lines. Worth knowing, the files, every screen and the original request are the
 * popup's, behind Open review.
 */
function ReviewAtAGlance({ review }: { review: ReviewDetail }) {
  const { connection } = useAppClient();
  const readImage = useMemo(() => imageReader(connection), [connection]);
  const pr = review.pullRequest ?? review.openPullRequest ?? null;
  const state = review.pullRequest?.state ?? null;
  const report = review.report ?? null;
  return (
    <>
      {pr === null ? null : (
        <a href={pr.url} target="_blank" rel="noreferrer" data-review-pull-request className="inline-flex w-fit items-center gap-0.5 text-sm font-medium text-brand underline-offset-2 hover:underline">
          {pullRequestLabel(pr.number, state)}
          <ArrowUpRightIcon aria-hidden className="size-3" />
        </a>
      )}
      <div data-review-receipt className="flex min-w-0 flex-col gap-3 text-base [overflow-wrap:anywhere]">
        {report === null ? <CompactReport report={null} answer={review.answer} /> : null}
        {report?.lead ? <ReportLead text={report.lead} /> : null}
        {report?.changed ? <ReportChanged text={report.changed} density="compact" /> : null}
        <RunScreenshots screenshots={review.screenshots} changedOnly limit={1} readImage={readImage} />
        <ChecksCount lines={reportCheckLines(report, review.checks)} />
      </div>
    </>
  );
}

/** The checks as one folded line, "Checks: 1 failed · 4 passed", a failure in its colour; open, each check's line under that one heading. */
function ChecksCount({ lines }: { lines: readonly ReportCheckLine[] }) {
  if (lines.length === 0) return null;
  const label = (
    <span>
      Checks:{" "}
      {checkCounts(lines).map(([state, part], i) => (
        <Fragment key={state}>
          {i === 0 ? null : " · "}
          <span {...(state === "failed" ? { "data-checks-failed": true, className: "font-semibold text-destructive" } : {})}>{part}</span>
        </Fragment>
      ))}
    </span>
  );
  return (
    <Fold data-review-checks label={label}>
      <ReportCheckList lines={lines} density="compact" />
    </Fold>
  );
}

/**
 * A hold's answers on the card: the note the popup's foot draws ({@link ReviewNote}). A question's words go
 * back as its reply. A review's go back as **Request changes**, beside **Open review**; while its box is empty
 * the action is **Done** only when the popup's foot leads with Done too (`reviewChoices`), with the same hint.
 * Otherwise where the work lands is the popup's choice, and an empty box has no action here. Words to send lead.
 */
function Answer({
  task,
  holdId,
  sessionId,
  onAnswered,
  review,
}: {
  task: CodingBoardTask;
  holdId: string;
  sessionId: string;
  onAnswered: (line: string) => void;
  /** A review's detail (when read) and how to open its popup; absent for a question. */
  review?: { detail: ReviewDetail | undefined; onOpen: () => void };
}) {
  const actions = useTaskActions(sessionId);
  const [words, setWords] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const detail = review?.detail;
  const { primary, doneLeads, open, suggestions } = reviewChoices(detail);
  const settled = detail !== undefined && doneLeads;
  const sendLeads = review === undefined || settled || words.trim() !== "";
  const send = async (verdict: Parameters<typeof actions.answer>[1], line: string) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await actions.answer(task, verdict, holdId);
      onAnswered(line);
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
      suggestions={suggestions}
      pending={pending}
      error={error}
      done={settled && detail ? { label: "Done", title: landHint(primary, detail, open), accept: () => void send({ verdict: "accepted" }, "Done") } : null}
      send={review ? { label: "Request changes", words: (note) => void send({ verdict: "revise", words: note }, `Asked for changes: ${note}`) } : { label: "Send reply", words: (text) => void send({ text }, text) }}
      actionClass={sendLeads ? PRIMARY : BUTTON}
      label={review ? "What should change" : "Your reply"}
      {...(review ? { placeholder: settled ? "What should change? Leave empty for Done" : "What should change? Where the work lands is in Open review" } : {})}
      before={
        review && (
          <button type="button" onClick={review.onOpen} className={sendLeads ? BUTTON : PRIMARY}>
            Open review
          </button>
        )
      }
    />
  );
}

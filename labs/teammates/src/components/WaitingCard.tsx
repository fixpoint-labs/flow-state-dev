/**
 * What a task waits on you for, as a card in the conversation: the whole
 * question, Markdown drawn compact, or for a run's review what you need to
 * decide on, read from the run's review stop by harness-manager's
 * `reviewDetail`, never from the hold's prompt: a headline, the run's report,
 * compact, the files it changed with their lines, the pull request the work is
 * on with its state, and the original request folded to one line. A question
 * takes a reply. A review's words go back as Request changes, folded until you
 * open it so an empty box never leads the card; Open review opens the task's
 * popup, where its verdict, checks and ways to land are; and when nothing is
 * left to land (the pull request already holds the work, or the host offers no
 * way), Done accepts it from here, as the popup's Done does. The card reads the
 * hold the board's task holds (the coding board view's `asks`, the one Inbox
 * reads) and answers through the Inbox client (`useTaskActions`), so an answer
 * from here, the popup or Inbox clears it everywhere. Answered here, it keeps
 * one line saying what you answered.
 */
import { useState, type ReactNode } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import type { OutputItem } from "@flow-state-dev/core/items";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { useSessionFeed } from "@flow-state-dev/react";
import { useAppClient, useTaskActions } from "../app";
import { REVIEW_HEADLINE } from "../lib/task";
import { latestReview, ownItems } from "../lib/task-rounds";
import { cn } from "../lib/utils";
import { MarkdownText } from "./flow-state/message-response";
import { reportCheckLines } from "./flow-state/run-report";
import { RunChanges } from "./flow-state/run-changes";
import { CompactReport, Fold, landHint } from "./TaskReview";

/** The one item type a card reads of a run session: its review stops. */
const REVIEW_STOPS = ["suspension"];

/** Up to this many changed files are listed open on the card; more fold behind their count. */
const FILES_OPEN = 3;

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
                <Reply task={task} holdId={hold.id} sessionId={sessionId} review={false} onAnswered={onAnswered} />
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
 * A review on the card: the headline, then from the run's latest review stop its report, compact, the
 * files it changed, the pull request the work is on and the original request, folded; then the answers
 * ({@link ReviewAnswers}). A hold whose run has no review to read shows its prompt, whole. The card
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
  const review = latestReview(ownItems((stops?.items ?? []) as readonly OutputItem[], requests));
  return (
    <>
      <div data-hold-ask className="flex flex-col gap-2">
        <p data-hold-headline className="text-base font-medium text-foreground">
          {REVIEW_HEADLINE}
        </p>
        {review === undefined ? <MarkdownText compact text={prompt} /> : <ReviewAtAGlance review={review} />}
      </div>
      {unanswerable !== null ? (
        <p className="text-xs text-muted-foreground">{unanswerable}</p>
      ) : (
        <ReviewAnswers task={task} review={review} holdId={holdId} sessionId={sessionId} onAnswered={onAnswered} onOpen={onOpen} />
      )}
    </>
  );
}

/** What to look at on a review, in the order you read it: what the run did, its files, its pull request, then the original request, folded. */
function ReviewAtAGlance({ review }: { review: ReviewDetail }) {
  const pr = review.pullRequest ?? review.openPullRequest ?? null;
  const state = review.pullRequest?.state ?? null;
  return (
    <>
      <CompactReport report={review.report} checks={review.checks} answer={review.answer} />
      {review.files != null || review.fileCount != null ? (
        <RunChanges
          files={review.files ?? null}
          {...(review.fileCount != null ? { fileCount: review.fileCount } : {})}
          {...(review.added != null ? { added: review.added } : {})}
          {...(review.removed != null ? { removed: review.removed } : {})}
          defaultOpen={(review.files?.length ?? 0) <= FILES_OPEN}
          className="border-border bg-card"
        />
      ) : null}
      {pr === null ? null : (
        <a href={pr.url} target="_blank" rel="noreferrer" data-review-pull-request className="inline-flex w-fit items-center gap-0.5 text-sm font-medium text-brand underline-offset-2 hover:underline">
          {`PR #${pr.number}${state === null ? "" : ` · ${state}`}`}
          <ArrowUpRightIcon aria-hidden className="size-3" />
        </a>
      )}
      {review.goal ? (
        <Fold data-review-goal label="Original request">
          <MarkdownText compact text={review.goal} />
        </Fold>
      ) : null}
    </>
  );
}

/**
 * A review's answers on the card. **Open review** leads to the popup. **Done** accepts from here when
 * nothing is left to land: the pull request already holds the work, or the host offers no way to land
 * (the popup's foot then leads with Done too); otherwise where the work lands is the popup's choice.
 * **Request changes…** opens the box whose words go back to the run.
 */
function ReviewAnswers({
  task,
  review,
  holdId,
  sessionId,
  onAnswered,
  onOpen,
}: {
  task: CodingBoardTask;
  review: ReviewDetail | undefined;
  holdId: string;
  sessionId: string;
  onAnswered: (line: string) => void;
  onOpen: () => void;
}) {
  const actions = useTaskActions(sessionId);
  const [changing, setChanging] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settled = review !== undefined && (review.openPullRequestTip === "pushed" || (review.lands ?? []).length === 0);
  const failing = review === undefined ? 0 : reportCheckLines(review.report ?? null, review.checks).filter((line) => line.state === "failed" || line.state === "not done").length;
  const done = async () => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await actions.answer(task, { verdict: "accepted" }, holdId);
      onAnswered("Done");
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : String(failed));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="flex flex-col gap-1.5">
      {changing ? <Reply task={task} holdId={holdId} sessionId={sessionId} review onAnswered={onAnswered} /> : null}
      <div className="flex flex-wrap items-center gap-2">
        {changing ? null : (
          <button type="button" aria-expanded={false} onClick={() => setChanging(true)} className={BUTTON}>
            Request changes…
          </button>
        )}
        <span className="flex-1" />
        <button type="button" onClick={onOpen} className={settled ? BUTTON : PRIMARY}>
          Open review
        </button>
        {settled ? (
          <button type="button" data-done disabled={pending} title={landHint(null, review!, failing)} onClick={() => void done()} className={PRIMARY}>
            Done
          </button>
        ) : null}
      </div>
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * The card's reply box. On a question, Send reply (or Cmd/Ctrl+Enter)
 * answers with its words. On a review, the words go back as Request changes.
 */
function Reply({ task, holdId, sessionId, review, onAnswered }: { task: CodingBoardTask; holdId: string; sessionId: string; review: boolean; onAnswered: (line: string) => void }) {
  const actions = useTaskActions(sessionId);
  const [words, setWords] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const text = words.trim();
  const send = async () => {
    if (text === "" || pending) return;
    setPending(true);
    setError(null);
    try {
      await actions.answer(task, review ? { verdict: "revise", words: text } : { text }, holdId);
      onAnswered(review ? `Asked for changes: ${text}` : text);
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : String(failed));
    } finally {
      setPending(false);
    }
  };
  const alert: ReactNode =
    error === null ? null : (
      <p role="alert" className="text-xs text-destructive">
        {error}
      </p>
    );
  return (
    <div className="flex flex-col gap-1.5">
      <textarea
        aria-label={review ? "What should change" : "Your reply"}
        value={words}
        rows={2}
        disabled={pending}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void send();
          }
        }}
        className="w-full rounded-md border border-border-strong bg-background p-2 text-sm focus-visible:border-ring focus-visible:outline-none"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending || text === ""} onClick={() => void send()} className={review ? BUTTON : PRIMARY}>
          {review ? "Request changes" : "Send reply"}
        </button>
      </div>
      {alert}
    </div>
  );
}

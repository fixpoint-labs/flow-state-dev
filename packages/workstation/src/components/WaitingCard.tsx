/**
 * What a task waits on you for, as a card in the conversation. A question is
 * the whole question, Markdown drawn compact, and takes a reply. An approval,
 * such as for a connector's tool, is all it asks for and takes a yes or a no. A run's review
 * is one line, like a collapsed task card: `Review: <title>`, the needs-you dot,
 * and under it the pull request the work is on with its state and the checks
 * counted, read from the run's review stop by harness-manager's `reviewDetail`,
 * never from the hold's prompt. Its actions are View PR (a new tab), Open,
 * the task's popup, where the review is read whole (the summary, What changed, the checks, the screens) and
 * changes are asked for, and the popup's own finishing button, so a review you have read is accepted from here. The card reads the hold the board's task holds (the coding board
 * view's `asks`, the one Inbox reads) and answers through the Inbox client
 * (`useTaskActions`), so an answer from here, the popup or Inbox clears it
 * everywhere. Answered here, it keeps one line saying what you answered.
 */
import { Fragment, useState } from "react";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { useTaskActions } from "../app";
import { pullRequestLabel, safePullRequestUrl } from "../lib/pull-requests";
import { startsOnYes } from "../lib/task";
import { useReviewStop } from "../lib/review-stop";
import { placeRefusal, taskButton } from "../lib/task-button";
import { cn } from "../lib/utils";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { reportCheckLines } from "@flow-state-dev/ui/components/run-report.tsx";
import { AttentionDot, TerminalIcon } from "./marks";
import { PullRequestLink } from "./PullRequestLink";
import { TaskRow } from "./TaskCard";
import { checkCounts, NoteBox } from "./task-parts";
import { errorText } from "@flow-state-dev/core/helpers";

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
  if (answered === undefined && hold !== undefined && kind === "review") return <ReviewLine task={task} holdId={hold.id} sessionId={sessionId} onAnswered={onAnswered} onOpen={onOpen} />;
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
          ) : kind === "approval" ? (
            <Decide task={task} holdId={hold.id} sessionId={sessionId} onAnswered={onAnswered} {...(startsOnYes(task) ? { yes: "Let it start", onOpen } : {})} />
          ) : (
            <div className="flex items-center gap-2 text-xs text-muted-foreground">
              <span className="flex-1">Workstation can't answer this kind of wait yet.</span>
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

/** One answer sent from a card: `send` calls the server, then `onAnswered` with the line the card keeps; a refusal stays on the card as `error`. */
function useAnswer(onAnswered: (line: string) => void) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const send = async (answer: () => Promise<void>, line: string) => {
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      await answer();
      onAnswered(line);
    } catch (failed) {
      setError(errorText(failed));
    } finally {
      setPending(false);
    }
  };
  return { pending, error, send };
}

/**
 * A review on the card, as one line drawn by the task card's own `TaskRow`: the terminal tile, the needs-you
 * dot, `Review: <title>`, and under it, read from the run's latest review stop, the pull request with its state
 * and the checks counted, a failure first in its colour. Its actions are View PR (the pull request, in a new
 * tab), Open (the review's popup), as the task card's Open, and the button the popup finishes it with
 * (`taskButton`), saying the same; each is named for its review so stacked lines
 * tell apart. The review itself (the summary, What changed, the checks, the screens) and asking for
 * changes are the popup's. Until the
 * run's stops are read the meta line holds a placeholder, never the hold's prompt, and a review that
 * can't be read here offers Open alone: nobody accepts work this line can't say anything of. The card reads its run's
 * stops once for the hold it draws (`useReviewStop`) and follows nothing: it holds no stream.
 */
function ReviewLine({ task, holdId, sessionId, onAnswered, onOpen }: { task: CodingBoardTask; holdId: string; sessionId: string; onAnswered: (line: string) => void; onOpen: () => void }) {
  const actions = useTaskActions(sessionId);
  const { pending, error, send } = useAnswer(onAnswered);
  const { review, read } = useReviewStop(task, holdId);
  // Its place is held while the review is read, so no button moves under a press already on its way.
  const { button, hint } = read && review === undefined ? { button: null, hint: undefined } : taskButton(task, { words: "", review, loading: !read });
  const press = button?.press.do === "verdict" ? button.press : undefined;
  // Why its work couldn't go where it was to, or why the press was refused.
  const problem = error ?? placeRefusal(task, review);
  const pr = review?.pullRequest ?? review?.openPullRequest ?? null;
  const meta = [
    ...(pr === null ? [] : [<span key="pr" data-review-pull-request>{pullRequestLabel(pr.number, review?.pullRequest?.state)}</span>]),
    ...(review === undefined ? [] : checkCounts(reportCheckLines(review.report ?? null, review.checks)).map(([state, part]) => (
      <span key={state} data-review-checks={state} {...(state === "failed" ? { className: "font-semibold text-destructive" } : {})}>
        {part}
      </span>
    ))),
  ];
  return (
    <section aria-label="Asks you" data-waiting="open" data-review-line data-hold-ask className="flex flex-col gap-1">
      <TaskRow
        wraps
        tile={<TerminalIcon />}
        mark={<AttentionDot />}
        title={`Review: ${task.title}`}
        meta={
          !read ? (
            <span data-review-loading role="status" aria-label="Loading the review" className="h-3 w-40 animate-pulse rounded bg-muted" />
          ) : meta.length === 0 ? undefined : (
            meta.map((part, i) => (
              <Fragment key={part.key}>
                {i === 0 ? null : <span aria-hidden>·</span>}
                {part}
              </Fragment>
            ))
          )
        }
        trailing={
          <>
            {pr === null || safePullRequestUrl(pr.url) === null ? null : (
              <PullRequestLink url={pr.url} arrow aria-label={`View pull request #${pr.number}`} linkClassName={cn(BUTTON, "inline-flex shrink-0 items-center gap-0.5 leading-8")}>
                View PR
              </PullRequestLink>
            )}
            <button type="button" onClick={onOpen} aria-label={`Open review: ${task.title}`} className={cn(press === undefined ? PRIMARY : BUTTON, "shrink-0")}>
              Open
            </button>
            {press === undefined ? null : (
              <button
                type="button"
                data-review-finish
                disabled={pending || !read}
                title={hint}
                aria-label={`${button!.label}: ${task.title}`}
                onClick={() => void send(() => actions.answer(task, press.answer, holdId), `${button!.label}, ${task.title}`)}
                className={cn(PRIMARY, "shrink-0")}
              >
                {button!.label}
              </button>
            )}
          </>
        }
      />
      {problem === null ? null : (
        <p {...(error === null ? {} : { role: "alert" })} data-review-problem className="px-3 text-xs text-destructive">
          {problem}
        </p>
      )}
    </section>
  );
}

/** An approval's yes and no on the card. A task's yes to start (`yes` says so) has Open in the no's place: its no is Stop, on the task. */
function Decide({ task, holdId, sessionId, onAnswered, yes, onOpen }: { task: CodingBoardTask; holdId: string; sessionId: string; onAnswered: (line: string) => void; yes?: string; onOpen?: () => void }) {
  const actions = useTaskActions(sessionId);
  const { pending, error, send } = useAnswer(onAnswered);
  const decide = (approved: boolean, line: string) => void send(() => actions.answer(task, { approved }, holdId), line);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" disabled={pending} onClick={() => decide(true, yes ?? "Approved")} className={PRIMARY}>
        {yes ?? "Approve"}
      </button>
      {onOpen === undefined ? (
        <button type="button" disabled={pending} onClick={() => decide(false, "Don't")} className={BUTTON}>
          Don't
        </button>
      ) : (
        <button type="button" onClick={onOpen} className={BUTTON}>
          Open task
        </button>
      )}
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** A question's reply on the card: the box the task's sheet has ({@link NoteBox}); its words go back as the reply. */
function Answer({ task, holdId, sessionId, onAnswered }: { task: CodingBoardTask; holdId: string; sessionId: string; onAnswered: (line: string) => void }) {
  const actions = useTaskActions(sessionId);
  const [words, setWords] = useState("");
  const { pending, error, send } = useAnswer(onAnswered);
  const reply = () => void send(() => actions.answer(task, { text: words.trim() }, holdId), words.trim());
  return (
    <NoteBox words={words} setWords={setWords} label="Your reply" pending={pending} error={error} send={reply}>
      {/* An empty box offers nothing to send. */}
      {words.trim() === "" ? null : (
        <button type="button" data-send disabled={pending} onClick={reply} className={PRIMARY}>
          Send reply
        </button>
      )}
    </NoteBox>
  );
}

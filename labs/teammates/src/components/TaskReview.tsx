/**
 * A coding task's review, as its popup draws it while the run waits on you:
 * the judge's verdict on top, then the run's report (the registry's
 * `RunReportView`, full: what changed, each check, what is worth knowing
 * beyond the change and any other section the run wrote), the files and the
 * original request; and, at the popup's foot, the note ({@link ReviewNote}:
 * **Done** while empty, **Request changes** once it has words) beside each way
 * to land the server offers (**Open pull request**, **Merge locally**). A branch with a pull
 * request already open from it offers **Push to PR #N** and a **View PR #N**
 * link instead: its work goes there, never onto a second one. When that pull
 * request already holds the work (the run pushed it), or has commits the
 * branch lacks, the review offers no way to land: the foot says so, links it,
 * and **Done** leads. Done on a task with a pull request waits for it to
 * merge; **Close task now** completes it at once.
 *
 * The report is the review's `report`, read by harness-manager's
 * `reviewDetail`; nothing here reads the answer's Markdown. An answer without
 * the report's headings shows whole as What changed. The checks the harness
 * ran (`review.checks`) are drawn first in the report's Checks. The screens
 * the run changed, before and after (`review.screenshots`), follow the
 * report, every pair of them, changed ones first.
 *
 * A failed or not-done check, and each note, offers a next step: a check's
 * puts a request in the compose box, for Request changes; a note's asks the
 * worker that filed the task to follow up. Nothing is sent from the body.
 */
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { ArrowUpRightIcon, ChevronRightIcon } from "lucide-react";
import { pullRequestLabel } from "../lib/pull-requests";
import { cn } from "../lib/utils";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { LandFailure, landLabel, orderedLands, roundCount, shortBranch, type ReviewAnswer, type ReviewLand } from "@flow-state-dev/ui/components/review-hold.tsx";
import { CommitTimeline } from "./CommitTimeline";
import { RunChanges, type RunChangesPatch } from "@flow-state-dev/ui/components/run-changes.tsx";
import { RunScreenshots, type ReadScreenshot } from "@flow-state-dev/ui/components/run-screenshots.tsx";
import { isOpenCheck, ReportChanged, ReportChecks, reportCheckLines, RunReportView, type ReportCheckLine, type ReportCheckState } from "@flow-state-dev/ui/components/run-report.tsx";

/** How sure the judge is, in a word. */
const confidenceWord = (confidence: number) => (confidence >= 0.85 ? "high" : confidence >= 0.6 ? "medium" : "low");

/** The verdict card's words and tone. Exported for its test. */
export interface Verdict {
  headline: string;
  body: string;
  /** The judge's confidence, 0 to 1; `null` when no judge read the run. */
  confidence: number | null;
  tone: "success" | "warning" | "destructive" | "muted";
}

/** How a check ended, in the words and order its counts are told: a failure first. */
const CHECK_WORDS: readonly (readonly [ReportCheckState, string])[] = [
  ["failed", "failed"],
  ["passed", "passed"],
  ["pre-existing", "pre-existing"],
  ["not done", "not done"],
  ["skipped", "skipped"],
  ["reported", "reported"],
];

/**
 * The check lines counted by how they ended, failure first, as `[state, "2 passed"]`; a state with none is
 * left out. The popup's verdict and the feed card both tell the checks from it, so they agree.
 */
export function checkCounts(lines: readonly Pick<ReportCheckLine, "state">[]): [ReportCheckState, string][] {
  return CHECK_WORDS.map(([state, words]): [ReportCheckState, number, string] => [state, lines.filter((line) => line.state === state).length, words])
    .filter(([, n]) => n > 0)
    .map(([state, n, words]) => [state, `${n} ${words}`]);
}

/** "Checks: 1 failed, 3 passed."; empty when there are none. */
function checksSentence(lines: readonly Pick<ReportCheckLine, "state">[]): string {
  const parts = checkCounts(lines).map(([, part]) => part);
  return parts.length === 0 ? "" : `Checks: ${parts.join(", ")}.`;
}

/**
 * The verdict at the top: the judge's outcome, held against the checks. A
 * *done* with a failed or not-done check says so in its headline, since that
 * is the gap before shipping.
 */
export function verdictOf(review: Pick<ReviewDetail, "judge">, lines: readonly Pick<ReportCheckLine, "state">[]): Verdict {
  const failed = lines.filter((line) => line.state === "failed").length;
  const notDone = lines.filter((line) => line.state === "not done").length;
  const checks = checksSentence(lines);
  const judge = review.judge;
  if (judge === null) return { headline: "No judge read this run", body: checks || "Read what changed and its checks below.", confidence: null, tone: "muted" };
  const reason = judge.reason.trim();
  const sure = `${reason === "" ? "The judge gave no reason" : reason.replace(/[.\s]+$/, "")}, with ${confidenceWord(judge.confidence)} confidence.`;
  const body = checks === "" ? sure : `${sure} ${checks}`;
  if (judge.verdict === "done") {
    if (failed > 0) return { headline: `Done, but ${failed} check${failed === 1 ? "" : "s"} failed`, body, confidence: judge.confidence, tone: "warning" };
    if (notDone > 0) return { headline: "Done, but not everything was checked", body, confidence: judge.confidence, tone: "warning" };
    return { headline: "Done", body, confidence: judge.confidence, tone: "success" };
  }
  if (judge.verdict === "not-done") return { headline: "Not done", body, confidence: judge.confidence, tone: "destructive" };
  if (judge.verdict === "ask") return { headline: "Needs your call", body, confidence: judge.confidence, tone: "warning" };
  return { headline: judge.verdict.charAt(0).toUpperCase() + judge.verdict.slice(1), body, confidence: judge.confidence, tone: "muted" };
}

/**
 * The judge's score as an ink ring: the score drawn solid, the remainder
 * dashed, the figure inside. No judge, an all-dashed ring and a dash.
 */
function ConfidenceRing({ confidence }: { confidence: number | null }) {
  const pct = confidence === null ? 0 : Math.round(Math.min(1, Math.max(0, confidence)) * 100);
  const r = 20;
  const around = 2 * Math.PI * r;
  const score = (around * pct) / 100;
  return (
    <div aria-hidden className="relative flex size-12 shrink-0 items-center justify-center" data-ring={pct}>
      <svg viewBox="0 0 48 48" className="absolute inset-0 size-12 -rotate-90" fill="none" strokeWidth="3">
        <circle cx="24" cy="24" r={r} stroke="var(--line3)" strokeDasharray="2 3" />
        {pct === 0 ? null : <circle cx="24" cy="24" r={r} stroke="var(--ink)" strokeLinecap="round" strokeDasharray={`${score} ${around}`} />}
      </svg>
      <span className="font-mono text-xs font-semibold text-foreground tabular-nums">{confidence === null ? "–" : `${pct}%`}</span>
    </div>
  );
}

/** A section's small upper-case heading. */
function Section({ label, aside, children }: { label: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">{label}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** A folded block: a chevron that turns as it opens, the same look as the Files block's. Exported for the popup's steps. */
export function Fold({ label, children, ...data }: { label: ReactNode; children: ReactNode } & Record<`data-${string}`, boolean | undefined>) {
  return (
    <details {...data} className="group rounded-lg border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3.5 py-2.5 text-sm text-text-2 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <div className="border-t border-border px-3.5 py-3">{children}</div>
    </details>
  );
}

/** A failed or not-done check's request, put in the compose box for Request changes. */
const checkRequest = (line: ReportCheckLine) => {
  const words = (line.detail === null ? line.title : `${line.title} (${line.detail})`).replace(/`/g, "");
  return line.state === "failed" ? `Fix the failing check: ${words}` : `Do this check: ${words}`;
};

/** Whether the note already asks for `request`, as a line of its own (a longer request holding it doesn't count; an edited line no longer does). Chips hide on it, appendRequest skips on it. */
const holdsRequest = (words: string, request: string) => words.split("\n").some((line) => line.trim() === request);

/** A request added to the compose box, once: on its own line under what is there, or alone in an empty box. Chips and the body's Request fix both add this way. */
export const appendRequest = (words: string, request: string) => (holdsRequest(words, request) ? words : words.trim() === "" ? request : `${words.trimEnd()}\n${request}`);

/**
 * A run's report in a card, compact: the registry's `RunReportView` over the `report` harness-manager read
 * (the board's task, a review), the checks the harness ran first in it; with no report, the answer as compact
 * Markdown. Nothing for neither.
 */
export function CompactReport({ report, checks, answer }: { report: ReviewDetail["report"]; checks?: ReviewDetail["checks"]; answer: string | null | undefined }) {
  if (report != null) return <RunReportView report={report} checks={checks ?? null} density="compact" />;
  return answer ? <MarkdownText compact text={answer} /> : null;
}

/**
 * The review's body: verdict, the run's report, Files and the original
 * request. `onDraft` puts words in the compose box; `onFollowUp` asks the
 * task's filer to follow up on a note. Either absent: no button.
 * `loadPatch` reads one changed file's diff, so a file in Files opens to it;
 * absent, the files list their lines and don't open. `filesOpen` starts the
 * Files list open (it was open while the run worked). `readImage` reads a
 * screenshot's bytes where a plain `<img>` can't authenticate.
 */
export function ReviewBody({
  review,
  onDraft,
  onFollowUp,
  loadPatch,
  readImage,
  filesOpen = false,
}: {
  review: ReviewDetail;
  onDraft?: (text: string) => void;
  onFollowUp?: (note: string) => void;
  loadPatch?: (path: string) => Promise<RunChangesPatch>;
  readImage?: ReadScreenshot;
  filesOpen?: boolean;
}) {
  const report = review.report ?? null;
  const checks = review.checks ?? null;
  const lines = reportCheckLines(report, checks);
  const verdict = verdictOf(review, lines);
  const onRequestFix = onDraft === undefined ? undefined : (line: ReportCheckLine) => onDraft(checkRequest(line));
  const round = review.round ?? null;
  const subjects = round?.subjects ?? review.subjects;
  // The log when the review carried one; an older review's bare subjects otherwise.
  const log = (round === null ? review.log : round.log) ?? subjects.map((subject) => ({ subject }));
  return (
    <div data-review-body className="flex flex-col gap-6 [overflow-wrap:anywhere]">
      <section aria-label="Verdict" data-review-judge data-tone={verdict.tone} className="flex items-start gap-4 rounded-lg border border-border bg-card px-4 py-4 shadow-(--shadow-card)">
        <ConfidenceRing confidence={verdict.confidence} />
        <div className="flex min-w-0 flex-col gap-1">
          <div className="text-base leading-6 font-semibold">{verdict.headline}</div>
          <p className="text-base leading-relaxed text-text-2">{verdict.body}</p>
        </div>
      </section>
      {report !== null ? (
        <RunReportView report={report} checks={checks} {...(onRequestFix ? { onRequestFix } : {})} {...(onFollowUp ? { onFollowUp } : {})} />
      ) : (
        // An answer with none of the report's headings: whole, as What changed, with the checks the harness ran.
        <div data-run-report="full" className="flex min-w-0 flex-col gap-6 text-base">
          {review.answer ? <ReportChanged text={review.answer} /> : null}
          <ReportChecks lines={lines} {...(onRequestFix ? { onRequestFix } : {})} />
        </div>
      )}
      {review.screenshots != null ? (
        <Section label="Screenshots">
          <RunScreenshots screenshots={review.screenshots} {...(readImage ? { readImage } : {})} />
        </Section>
      ) : null}
      {/* Files, then the commits and the original request, folded: one group, closer together than the sections above. */}
      <div className="flex flex-col gap-2 empty:hidden">
        {review.files != null || review.fileCount != null ? (
          // A round on a branch with earlier commits: the files are the whole branch's, and say so beside the round's commits.
          <Section label={round === null ? "Files" : "Files on the branch"}>
            <RunChanges
              files={review.files ?? null}
              {...(review.fileCount != null ? { fileCount: review.fileCount } : {})}
              {...(review.added != null ? { added: review.added } : {})}
              {...(review.removed != null ? { removed: review.removed } : {})}
              {...(loadPatch ? { loadPatch } : {})}
              defaultOpen={filesOpen}
              className="rounded-lg border-border bg-card [&>button]:px-3.5 [&>button]:py-2.5"
            />
          </Section>
        ) : null}
        {subjects.length > 0 ? (
          <Fold
            data-review-commits
            label={round === null ? `${review.commits ?? subjects.length} commit${(review.commits ?? subjects.length) === 1 ? "" : "s"}` : roundCount(round, review.commits)}
          >
            <CommitTimeline commits={log} />
          </Fold>
        ) : null}
        {review.goal ? (
          <Fold data-review-goal label="Original request">
            <MarkdownText compact text={review.goal} />
          </Fold>
        ) : null}
      </div>
    </div>
  );
}

/** One bar of {@link ReviewSkeleton}, its width given. */
const Bar = ({ className }: { className: string }) => <div className={cn("h-3 animate-pulse rounded bg-muted", className)} />;

/**
 * The review's shape while its body is read: the verdict card, the report's sections and the folds under them,
 * each a placeholder, so the review lands where it was drawn without a jump.
 */
export function ReviewSkeleton() {
  return (
    <div data-testid="review-skeleton" role="status" aria-label="Loading the review" className="flex flex-col gap-6">
      <div className="flex items-start gap-4 rounded-lg border border-border bg-card px-4 py-4 shadow-(--shadow-card)">
        <div className="size-12 shrink-0 animate-pulse rounded-full bg-muted" />
        <div className="flex flex-1 flex-col gap-2 pt-1">
          <Bar className="w-1/3" />
          <Bar className="w-5/6" />
        </div>
      </div>
      {["w-2/3", "w-1/2"].map((width, i) => (
        <div key={i} className="flex flex-col gap-3">
          <Bar className="h-2.5 w-24" />
          <Bar className="w-full" />
          <Bar className={width} />
        </div>
      ))}
      <div className="flex flex-col gap-2">
        <div className="h-10 animate-pulse rounded-lg border border-border bg-card" />
        <div className="h-10 animate-pulse rounded-lg border border-border bg-card" />
      </div>
    </div>
  );
}

/**
 * A coding task's line under the title, its parts "·"-joined: what it ran on, what it spent, the
 * current attempt's time so far (waits included) and, while its run waits for review, its commits and
 * branch; then each pull request, a link once its address is known. `on` is "Claude Code ·
 * claude-opus-5-5"; `tokens` is "1.3M tokens". `loading`: the review is still being read, so a placeholder holds
 * the place of its commits and branch. Nothing to say: no line.
 */
export function RunMeta({
  review,
  loading = false,
  on,
  tokens,
  total,
  pullRequests,
}: {
  review?: ReviewDetail;
  loading?: boolean;
  on?: string;
  tokens?: string;
  /** The current attempt's time so far, waits included ("2d 3h"). */
  total?: string;
  pullRequests?: ReadonlyArray<{ number: number; url?: string }>;
}) {
  const prs = pullRequests ?? review?.pullRequests ?? [];
  const commits = review?.commits == null ? null : `${review.commits} commit${review.commits === 1 ? "" : "s"}`;
  const parts: ReactNode[] = [
    on === undefined ? null : (
      <span key="on" data-harness>
        {on}
      </span>
    ),
    tokens === undefined ? null : <span key="tokens">{tokens}</span>,
    total === undefined ? null : (
      <span key="total" title="Time on this attempt, waits included" data-run-total>
        {total}
      </span>
    ),
    loading && review === undefined ? <span key="loading" aria-hidden data-run-meta-loading className="inline-block h-3 w-40 animate-pulse rounded bg-muted" /> : null,
    commits === null ? null : (
      <span key="commits" data-review-commit-count>
        {commits}
      </span>
    ),
    review == null || review.branch === null ? null : (
      <span key="branch" title={review.branch} data-review-branch>
        {shortBranch(review.branch)}
      </span>
    ),
    ...prs.map((pr) =>
      pr.url === undefined ? (
        <span key={pr.number} data-meta-pull-request>
          #{pr.number}
        </span>
      ) : (
        <a key={pr.number} href={pr.url} target="_blank" rel="noreferrer" data-meta-pull-request className="inline-flex items-center gap-0.5 font-medium text-brand underline-offset-2 hover:underline">
          #{pr.number}
          <ArrowUpRightIcon aria-hidden className="size-3" />
        </a>
      ),
    ),
  ].filter((part) => part !== null);
  if (parts.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-mono text-xs text-text-3" data-run-meta>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i === 0 ? null : <span aria-hidden>·</span>}
          {part}
        </Fragment>
      ))}
    </div>
  );
}

/**
 * Each way to land, as the footer's buttons say it: onto the pull request the work is already on, "Push update";
 * onto one open from the branch, the registry's "Push to PR #N".
 */
const landButton = (land: ReviewLand, review: Pick<ReviewDetail, "openPullRequest" | "pullRequest"> | undefined): string =>
  land === "pull-request" && review?.pullRequest != null && review.openPullRequest?.url === review.pullRequest.url
    ? "Push update"
    : land === "pull-request" && review?.openPullRequest == null
      ? "Open pull request"
      : landLabel(land, review?.openPullRequest);

/** What the primary button does, in a line under the buttons. Exported for its test. */
export function landHint(
  land: ReviewLand | null,
  review: Pick<ReviewDetail, "branch" | "openPullRequest" | "openPullRequestTip" | "pullRequest" | "commits" | "awaitsPullRequests" | "pullRequests">,
  open: number,
): string {
  const branch = review.branch === null ? "the run's branch" : shortBranch(review.branch);
  const onto = review.openPullRequest ?? null;
  const on = review.pullRequest ?? null;
  // The server offers no push onto a pull request that already holds the work, or has commits the branch lacks.
  const tip = land === null && onto !== null ? (review.openPullRequestTip ?? null) : null;
  // What Done does beside a pull request: the server says whether it waits on it.
  const doneThen = review.awaitsPullRequests === true ? "Done keeps the task open until it merges." : "Done completes the task.";
  // The task's own pull request, when none is the branch's: the server waits on every one the task has.
  const taskPr = on ?? (review.awaitsPullRequests === true ? (review.pullRequests?.at(-1) ?? null) : null);
  const said =
    land === null && on?.state === "merged"
      ? `PR #${on.number} merged. Done completes the task.`
      : land === null && review.commits === 0
        ? "No changes. Done completes the task."
        : tip === "pushed"
          ? `Work is on PR #${onto!.number}; nothing is left to push. ${doneThen}`
          : tip === "diverged"
            ? `PR #${onto!.number} has commits ${branch} doesn't, so nothing is pushed to it. Request changes to reconcile them, or Done to leave the work where it is.`
            : land === "pull-request"
              ? onto !== null
                ? `Pushes ${branch} to PR #${onto.number}, already open from it; no second PR is opened.`
                : `Opens a PR from ${branch}, with the goal, commits, checks and the judge's verdict as its description.`
              : land === "merge"
                ? `Merges ${branch} into your checkout.`
                : taskPr !== null && on?.state !== "closed"
                  ? `Work is on PR #${taskPr.number}. ${doneThen}`
                  : "Done completes the task; the branch stays as it is.";
  return open === 0 ? said : `${said} ${open} check${open === 1 ? " is" : "s are"} still open.`;
}

/**
 * What a review offers, the one rule the popup's foot and the conversation's card both follow: the ways
 * to land in order (a failed one first, as Retry), the one that leads, whether Done leads (no way to
 * land), and how many checks are still failed or not done.
 */
export function reviewChoices(review: ReviewDetail | undefined) {
  const ordered = orderedLands(review?.lands ?? [], review?.landFailed ?? null);
  const openLines = review === undefined ? [] : reportCheckLines(review.report ?? null, review.checks).filter(isOpenCheck);
  // Each open check's request, a failure first, for the note's chips.
  const suggestions = [...openLines].sort((a, b) => Number(b.state === "failed") - Number(a.state === "failed")).map(checkRequest);
  return { ordered, primary: ordered[0] ?? null, doneLeads: ordered.length === 0, open: openLines.length, suggestions };
}

/**
 * The note at a review's foot, popup and card alike: the box, a chip per open check's request (a click adds it
 * to the box, and a chip in the box hides; the box never starts filled), and one action: `done` while the box is empty, `send` once it has
 * words (Cmd/Ctrl+Enter too). `before` and `after` are the foot's other buttons, beside the action.
 */
export function ReviewNote({ words, setWords, suggestions, pending, error, done, send: action, actionClass, label, placeholder, before, after }: {
  words: string;
  setWords: (words: string) => void;
  suggestions: readonly string[];
  pending: boolean;
  error: string | null;
  /** The action on an empty box; `null` for none. */
  done: { label: string; title?: string; accept: () => void } | null;
  /** The action on a box with words. */
  send: { label: string; words: (words: string) => void };
  actionClass: string;
  label: string;
  placeholder?: string;
  before?: ReactNode;
  after?: ReactNode;
}) {
  const note = words.trim();
  const chips = suggestions.filter((request) => !holdsRequest(words, request));
  const send = () => {
    if (note !== "") action.words(note);
  };
  return (
    <div data-review-note className="flex flex-col gap-2">
      <textarea
        aria-label={label}
        value={words}
        rows={2}
        disabled={pending}
        onChange={(e) => setWords(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            send();
          }
        }}
        {...(placeholder ? { placeholder } : {})}
        className="w-full resize-none rounded-xl border border-border-strong bg-card px-3.5 py-3 text-sm placeholder:text-text-3 focus-visible:border-ring focus-visible:outline-none"
      />
      {chips.length === 0 ? null : (
        <div role="group" aria-label="Suggested changes" className="flex flex-wrap gap-1.5">
          {chips.map((request, i) => (
            <button
              key={`${i}:${request}`}
              type="button"
              data-suggestion
              disabled={pending}
              title={request}
              onClick={() => setWords(appendRequest(words, request))}
              className="max-w-full truncate rounded-full border border-border-strong px-2.5 py-0.5 text-xs text-text-2 hover:bg-accent hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {request}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex-1" />
        {before}
        {note !== "" ? (
          <button type="button" data-send disabled={pending} onClick={send} className={actionClass}>
            {action.label}
          </button>
        ) : done === null ? null : (
          <button type="button" data-done disabled={pending} {...(done.title ? { title: done.title } : {})} onClick={done.accept} className={actionClass}>
            {done.label}
          </button>
        )}
        {after}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

/**
 * The review's foot, pinned below the popup's scrolling body: the note
 * ({@link ReviewNote}: **Done** accepts without landing, **Request changes**
 * sends the words back) and the ways to land, each an accept carrying the
 * words as its note (the coding session reads it if landing fails). Where the server says Done waits on the work's open pull
 * request (`awaitsPullRequests`), **Close task now** completes it at once. A failed
 * landing shows why, and its way comes first, as **Retry**. A hold whose
 * review can't be read (not a coding run's, or not read yet) gets the same
 * foot with its prompt above the box: Done and Request changes, no ways to land.
 */
export function ReviewFooter({
  review,
  prompt,
  words,
  setWords,
  answer,
  unanswerable,
  holdId,
  loading = false,
}: {
  /** The run's review; `undefined` while it is read, or when the hold has none to read. */
  review: ReviewDetail | undefined;
  /** The hold's own prompt, folded, for a hold with no review to read. */
  prompt?: string;
  /** The review is still being read: nothing answers it until it is on screen. */
  loading?: boolean;
  words: string;
  setWords: (words: string) => void;
  answer: (answer: ReviewAnswer) => Promise<void>;
  unanswerable: string | null;
  holdId: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null | undefined>(undefined);
  // A new hold on the board starts a fresh foot, but not while a verdict is still landing.
  const seenHold = useRef(holdId);
  useEffect(() => {
    if (seenHold.current === holdId) return;
    seenHold.current = holdId;
    if (pending) return;
    setSent(undefined);
    setError(null);
  }, [holdId, pending]);
  const failed = review?.landFailed ?? null;
  // A review asked again after a landing failed is a new ask: its buttons come back.
  const ask = holdId ?? failed?.message ?? null;
  if (unanswerable !== null) {
    return (
      <p className="text-xs text-muted-foreground" data-review-unanswerable>
        {unanswerable}
      </p>
    );
  }
  if (sent !== undefined && sent === ask) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        Sent.
      </p>
    );
  }
  // Nothing answers a review still being read, or one whose answer is landing.
  const busy = pending || loading;
  const send = async (reply: ReviewAnswer) => {
    if (busy) return;
    setPending(true);
    setError(null);
    try {
      await answer(reply);
      setSent(ask);
      setWords("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The answer didn't go through.");
    } finally {
      setPending(false);
    }
  };
  const note = words.trim();
  const accept = (land?: ReviewLand) => void send({ verdict: "accepted", ...(land ? { land } : {}), ...(land && note !== "" ? { words: note } : {}) });
  const close = () => void send({ verdict: "accepted", close: true });
  const { ordered, primary, open, suggestions } = reviewChoices(review);
  const others = ordered.slice(1);
  const label = (land: ReviewLand) => (failed?.land === land ? `Retry: ${landButton(land, review)}` : landButton(land, review));
  const onto = review?.openPullRequest ?? null;
  // The pull request the work is already on, with its state as read; else the one open from the branch.
  const on = review?.pullRequest ?? null;
  const linked = on ?? onto;
  // Done waits on the task's pull requests until they merge or close; Close task now doesn't.
  // Done waits on the PR only where the server says it does, and never on one that merged or closed.
  // With no PR from the branch, it is the task's own (one the run opened on a branch it switched to, or an earlier run's).
  const waitsOn = review?.awaitsPullRequests === true && on?.state !== "merged" && on?.state !== "closed" ? (linked ?? review?.pullRequests?.at(-1) ?? null) : null;
  const done = linked === null && waitsOn === null && (review?.commits ?? 0) > 0 && ordered.length > 0 ? "Done (keep branch)" : "Done";
  const primaryClass =
    "h-9 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";
  // A disabled secondary keeps its border, so it still reads as a button; only its words dim.
  const secondary = "h-9 rounded-md border border-border-strong px-3.5 text-sm font-medium hover:bg-accent disabled:cursor-not-allowed disabled:text-text-3 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <section aria-label="Your review" data-review-footer className="flex flex-col gap-3 py-1">
      {review === undefined && prompt ? (
        <Fold data-review-prompt label="What the run asks">
          <MarkdownText compact text={prompt} />
        </Fold>
      ) : null}
      <LandFailure failed={failed} />
      {(review?.landAttempts?.length ?? 0) > 1 ? (
        <ol data-land-attempts className="list-decimal pl-4 text-xs text-muted-foreground">
          {review!.landAttempts!.map((attempt, i) => (
            <li key={i} title={attempt.message} className="line-clamp-2">
              Try {i + 1}: {attempt.message}
            </li>
          ))}
        </ol>
      ) : null}
      <ReviewNote
        words={words}
        setWords={setWords}
        suggestions={suggestions}
        pending={busy}
        done={{ label: done, accept: () => accept() }}
        error={error}
        send={{ label: "Request changes", words: (note) => void send({ verdict: "revise", words: note }) }}
        actionClass={primary === null ? primaryClass : secondary}
        label="Note for the run"
        placeholder={primary === null ? "What should change? Sent with Request changes" : "What should change, or a note the run reads if landing fails"}
        before={others.map((land) => (
          <button key={land} type="button" data-land={land} disabled={busy} onClick={() => accept(land)} className={secondary}>
            {label(land)}
          </button>
        ))}
        after={
          primary === null ? null : (
            <button type="button" data-land={primary} disabled={busy} onClick={() => accept(primary)} className={primaryClass}>
              {label(primary)}
            </button>
          )
        }
      />
      <p className="text-xs leading-relaxed text-text-3" data-land-hint>
        {/* Done waits on the review being on screen: no verdict on work nobody has seen. Say so, so it doesn't look broken. */}
        {loading ? <span data-review-loading>Loading the review…</span> : landHint(primary, review ?? { branch: null, commits: null }, open)}
        {linked === null ? null : (
          <>
            {" "}
            <a href={linked.url} target="_blank" rel="noreferrer" data-open-pull-request className="inline-flex items-center gap-0.5 font-medium text-brand underline-offset-2 hover:underline">
              {on === null ? `View PR #${linked.number}` : pullRequestLabel(on.number, on.state)}
              <ArrowUpRightIcon aria-hidden className="size-3" />
            </a>
          </>
        )}
        {waitsOn === null ? null : (
          <>
            {" "}
            <button
              type="button"
              disabled={busy}
              onClick={close}
              title={`Completes the task now, without waiting on PR #${waitsOn.number}. The PR stays as it is.`}
              className="font-medium text-text-2 underline underline-offset-2 hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              Close task now
            </button>
          </>
        )}
      </p>
    </section>
  );
}

/**
 * The compose at the popup's foot while a task is open and nothing waits on
 * you: its words join the task's brief (the board's steer). Enter sends,
 * Shift+Enter starts a new line.
 */
export function SteerCompose({
  words,
  setWords,
  steer,
  placeholder,
  quickReplies,
}: {
  words: string;
  setWords: (words: string) => void;
  /** Resolves to the board's note when it kept the words but no turn started for them. */
  steer: (message: string) => Promise<string | undefined>;
  placeholder?: string;
  /** Lines one press sends as they are, shown under the box. */
  quickReplies?: readonly string[];
}) {
  const [pending, setPending] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string; note?: boolean } | null>(null);
  const send = async (quick?: string) => {
    const message = (quick ?? words).trim();
    if (message === "" || pending) return;
    setPending(true);
    setSaid(null);
    try {
      const note = await steer(message);
      // A quick reply leaves what was typed in the box.
      if (quick === undefined) setWords("");
      // Kept, but nothing runs on it yet: say so, rather than "sent".
      setSaid(note === undefined ? { ok: true, text: "Sent to the task." } : { ok: true, text: note, note: true });
    } catch (error) {
      setSaid({ ok: false, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setPending(false);
    }
  };
  return (
    <section aria-label="Steer" className="flex flex-col gap-2 py-1">
      {/* One line tall, as the composer: the box grows with what is typed, up to a limit, then scrolls. */}
      <div className="flex items-end gap-2 rounded-xl border border-border-strong bg-card p-1.5 pl-2 focus-within:border-ring">
        <textarea
          aria-label="Steer this task"
          data-testid="task-action-steer-input"
          value={words}
          rows={1}
          disabled={pending}
          placeholder={placeholder ?? "Steer this task: what to do differently, or what else it should know"}
          onChange={(e) => setWords(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send();
            }
          }}
          className="block field-sizing-content max-h-40 min-h-8 flex-1 resize-none overflow-y-auto bg-transparent px-1.5 py-1.5 text-sm leading-5 outline-none placeholder:text-text-3"
        />
        <button
          type="button"
          data-testid="task-action-steer"
          aria-label={pending ? "Sending…" : "Send"}
          title={pending ? "Sending…" : "Send"}
          disabled={pending || words.trim() === ""}
          onClick={() => void send()}
          className="h-8 shrink-0 rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          Send
        </button>
      </div>
      {quickReplies === undefined || quickReplies.length === 0 ? null : (
        <div aria-label="Quick replies" role="group" className="flex flex-wrap gap-1.5">
          {quickReplies.map((reply) => (
            <button
              key={reply}
              type="button"
              disabled={pending}
              onClick={() => void send(reply)}
              className="rounded-full border border-border-strong px-2.5 py-0.5 text-xs text-text-2 hover:bg-accent hover:text-foreground disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              {reply}
            </button>
          ))}
        </div>
      )}
      {said === null ? null : (
        <p
          role={said.ok ? "status" : "alert"}
          data-testid={!said.ok ? "task-action-refusal" : said.note ? "task-action-note" : "task-action-outcome"}
          className={cn("text-xs", !said.ok ? "text-destructive" : said.note ? "text-foreground" : "text-muted-foreground")}
        >
          {said.text}
        </p>
      )}
    </section>
  );
}

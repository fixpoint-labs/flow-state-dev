/**
 * What a coding task came back with, as its sheet draws it, wherever the work
 * went: the run's report (the registry's `RunReportView`, full: what changed,
 * each check, what is worth knowing beyond the change and any other section
 * the run wrote), the screens it changed, before and after, its files and its
 * commits.
 *
 * It reads one shape, harness-manager's `ReviewDetail`: the review a run
 * waits on you with, or the result the board keeps with the task
 * (`shownResult`). Nothing here reads the answer's Markdown. An answer without
 * the report's headings shows whole as What changed.
 *
 * A failed or not-done check, and each note, offers a next step: a check's
 * puts a request in the sheet's box, for Ask for changes; a note's asks the
 * worker that filed the task to follow up. Nothing is sent from here.
 */
import { Fragment, type ReactNode } from "react";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { cn } from "../lib/utils";
import { roundCount } from "@flow-state-dev/ui/components/review-hold.tsx";
import { CommitTimeline } from "./CommitTimeline";
import { RunChanges, type RunChangesPatch } from "@flow-state-dev/ui/components/run-changes.tsx";
import { RunScreenshots, type ReadScreenshot } from "@flow-state-dev/ui/components/run-screenshots.tsx";
import { ReportChanged, ReportChecks, reportCheckLines, RunReportView, type ReportCheckLine } from "@flow-state-dev/ui/components/run-report.tsx";
import { checkRequest, Fold } from "./task-parts";
import type { RunChangesAnswer } from "./use-run-changes";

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

/**
 * What a task's latest finished run came back with, as one shape: its review while it waits on one, else the result
 * the board keeps with the task, with the files and commits `changes` read from its checkout. A coding task
 * the board keeps no result for has its answer alone. `undefined` before a run finished.
 */
export function shownResult(
  task: Pick<CodingBoardTask, "result" | "detail" | "report">,
  review: ReviewDetail | undefined,
  changes: RunChangesAnswer | undefined,
): ReviewDetail | undefined {
  if (review !== undefined) return review;
  const kept = task.result ?? (task.detail?.answer == null ? null : { answer: task.detail.answer, report: task.report, branch: null, checks: null, screenshots: null });
  if (kept === null) return undefined;
  const diff = changes?.diff?.verified ? changes.diff : null;
  const commits = changes?.commits?.verified ? changes.commits : null;
  return {
    branch: kept.branch,
    commits: commits?.count ?? null,
    subjects: commits?.subjects ?? [],
    log: commits?.log ?? null,
    checks: kept.checks,
    screenshots: kept.screenshots,
    answer: kept.answer,
    report: kept.report,
    files: diff?.files ?? null,
    fileCount: diff?.fileCount ?? null,
    added: diff?.added ?? null,
    removed: diff?.removed ?? null,
  };
}

/**
 * The result: the run's report, its screenshots, Files and its commits.
 * `onDraft` puts words in the sheet's box; `onFollowUp` asks the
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
  const onRequestFix = onDraft === undefined ? undefined : (line: ReportCheckLine) => onDraft(checkRequest(line).text);
  const round = review.round ?? null;
  const subjects = round?.subjects ?? review.subjects;
  // The log when the review carried one; an older review's bare subjects otherwise.
  const log = (round === null ? review.log : round.log) ?? subjects.map((subject) => ({ subject }));
  return (
    <div data-review-body className="flex flex-col gap-6 [overflow-wrap:anywhere]">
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
      {/* Files, then the commits, folded: one group, closer together than the sections above. */}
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
      </div>
    </div>
  );
}

/** One bar of {@link ReviewSkeleton}, its width given. */
const Bar = ({ className }: { className: string }) => <div className={cn("h-3 animate-pulse rounded bg-muted", className)} />;

/**
 * A task's shape while its body is read, a review's above all: the verdict card, the report's sections and the folds
 * under them, each a placeholder, so the body lands where it was drawn without a jump. Held back a moment, so a quick
 * read never flashes it.
 */
export function ReviewSkeleton({ label = "Loading the review" }: { label?: string }) {
  return (
    <div data-testid="review-skeleton" role="status" aria-label={label} className="flex flex-col gap-6 [animation:wsp-appear_240ms_200ms_both]">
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

/** A coding task's line under the title, its parts "·"-joined: what it ran on, what it spent, and the current attempt's time so far (waits included). Nothing to say: no line. */
export function RunMeta({ on, tokens, total }: {
  /** "Claude Code · claude-opus-5-5" */
  on?: string;
  /** "1.3M tokens" */
  tokens?: string;
  /** "2d 3h" */
  total?: string;
}) {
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

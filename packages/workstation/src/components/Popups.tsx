import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { waitsForRelease } from "@flow-state-dev/orchestration/tasks";
import { ArrowUpRightIcon, ChevronRightIcon, EllipsisIcon, GitPullRequestArrowIcon, SquareTerminalIcon } from "lucide-react";
import { conversationLines, useSessionFeed, useView, type ItemLine } from "@flow-state-dev/react";
import type { ToolOutputItem } from "@flow-state-dev/core/items";
import { followsOfTask, routinesOfView, routinesView, type RosterEntry, type WorkerMessageResourceState } from "@flow-state-dev/workforce/browser";
import { PullRequestCheckLine } from "@flow-state-dev/workforce/react";
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import {
  useAppClient,
  useRecordedFiles,
  useTaskActions,
  useTaskDetail,
  useTasks,
  useTaskWork,
} from "../app";
import { coderLabel, useDelegates } from "../lib/coders";
import { takesTasks } from "../lib/roster";
import { imageReader } from "../lib/files";
import { landedLabel, safePullRequestUrl, teammatePullRequests } from "../lib/pull-requests";
import { runPatchReader } from "../lib/run-patch";
import { waitsFor, waitsOnPullRequest, holdOf, attemptDurationMs, attemptRunningMs, elapsedText, harnessOf, modelOf, taskStanding, taskStatus, workerOf } from "../lib/task";
import { useCopy } from "../lib/use-copy";
import { useNow, useStale } from "../lib/use-watch";
import { exchangeOf, useTalk } from "../lib/talk";
import { taskPresentation } from "../lib/task-presentation";
import { cn } from "../lib/utils";
import type { Look } from "../lib/looks";
import { Avatar } from "./Avatar";
import { ErrorBody } from "@flow-state-dev/ui/components/error.tsx";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { LandedOutcome, type ReviewAnswer } from "@flow-state-dev/ui/components/review-hold.tsx";
import { Spend } from "@flow-state-dev/ui/components/spend.tsx";
import { StreamingIndicator } from "@flow-state-dev/ui/components/streaming-indicator.tsx";
import { TaskActions, type TaskActionCalls, type TaskRerunOption } from "@flow-state-dev/ui/components/task-actions.tsx";
import { workingStatus } from "@flow-state-dev/ui/components/working-status.ts";
import { SessionOverlay } from "@flow-state-dev/ui/components/session-overlay.tsx";
import { UiFill, useUiSlot } from "@flow-state-dev/app/react";
import { WORKSTATION_KIT } from "../lib/plugin-fills";
import { useFillLinks } from "./fill-links";
import type { WorkstationSheetProps } from "./fill-props";
import { RunningChanges } from "./RunningChanges";
import { useSheetAnchored, useTaskAnchored } from "./task-anchors";
import { Steps } from "./Steps";
import { appendRequest, CompactReport, Fold, ReviewBody, ReviewFooter, ReviewSkeleton, RunMeta, SteerCompose } from "./TaskReview";
import { runsOn, taskLine } from "./TaskCard";
import { PlanChecklist } from "./PlanChecklist";
import { useLineRenderers } from "./lines";
import { stepOf } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { durationText, tokenTotal } from "@flow-state-dev/ui/components/spend.tsx";
import { knownToolVerbs } from "@flow-state-dev/ui/components/tool-grouping.ts";
import { errorText } from "@flow-state-dev/core/helpers";

/**
 * What a popup shows: a task one conversation filed, one message a worker sent, or a sheet a
 * sidebar item or a plugin's panel tab opens (a fill of the `workstation` kit's `sheets` slot, by
 * its key), for one of its items when a panel tab's `SheetItem` opened it.
 * A task popup docks beside the panel while the panel shows a card or row for its task
 * (`task-anchors`), and floats centred over the conversation otherwise, whatever opened it.
 */
export type Popup =
  | { kind: "task"; sessionId: string; taskId: string }
  | { kind: "message"; from: string; to: string; messageId: string; text: string }
  | { kind: "sheet"; sheet: string; item?: string };

/** A failed or cancelled task's reason, its first line only; the popup has the whole. */
export function reasonLine(task: Pick<CodingBoardTask, "error">): string | undefined {
  const line = task.error?.split("\n").find((l) => l.trim() !== "")?.trim();
  return line === "" ? undefined : line;
}

/** The line a task waiting on its pull request offers, while nothing tells it of a merge. */
export const PULL_REQUEST_HINT = "Merged? Say so here and I'll check.";

/** The quick replies under the box while a run waits on its pull request: each sends as typed. */
const PULL_REQUEST_REPLIES = ["It's merged", "Address review comments"] as const;

/** A tool the registry's words call running a command: each harness's shell tool. */
const isCommand = (tool: string) => knownToolVerbs(tool)?.singular === "ran a command";

/**
 * How many shell commands a run's lines ran, done or failed; one still running
 * isn't counted. Known by the tool's name in the registry's vocabulary. Given
 * the run's request, only that request's calls count: a retry runs in the
 * same session.
 */
export function commandsRun(lines: readonly ItemLine[], requestId?: string): number {
  return lines
    .flatMap((line) => (line.kind === "steps" ? line.items : []))
    .filter((item): item is ToolOutputItem => item.type === "tool_output")
    .map((call) => stepOf(call))
    .filter((step) => isCommand(step.tool) && step.state !== "running" && (requestId === undefined || step.requestId === requestId)).length;
}

/** What a coding task's popup says the run did: the files it recorded, its commands, and how long it took. */
export interface RunSummary {
  /** The files the run's harness recorded touching; `null` when the harness records none (Codex and Cursor today). */
  files: { count: number; truncated: boolean } | null;
  commands: number;
  /** Only once the task ended. */
  durationMs?: number;
}

/**
 * "Edited 2 files · ran 5 commands · 2m 14s", with what the run didn't do
 * left out, and no file part for a harness that records none (never "0
 * files"). Empty when there is nothing to say.
 */
export function runSummaryLine({ files, commands, durationMs }: RunSummary): string {
  const n = files?.count ?? 0;
  const parts = [
    n === 0 ? null : `edited ${n}${files?.truncated ? "+" : ""} file${n === 1 && !files?.truncated ? "" : "s"}`,
    commands === 0 ? null : `ran ${commands} command${commands === 1 ? "" : "s"}`,
    durationMs === undefined ? null : durationText(durationMs),
  ].filter((p): p is string => p !== null);
  const line = parts.join(" · ");
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** How a sent message stands. */
export type AnswerStatus = "working" | "delivered" | "replied";

/**
 * How a message stands, from the message log: `replied` by a reply message
 * (one a waited send took as its result is in the log too); `delivered` once a
 * message its sender doesn't wait on lands, since nothing answers it on its
 * own; `working` until then.
 */
export const answerIn = (talk: readonly WorkerMessageResourceState[], messageId: string): AnswerStatus => {
  const reply = talk.find((row) => row.inReplyTo === messageId);
  if (reply !== undefined) return "replied";
  const sent = talk.find((row) => row.id === messageId);
  if (sent?.status === "delivered" && sent.deadlineAt === undefined) return "delivered";
  return "working";
};

/**
 * Who to ask to follow up on an ended task: the worker whose conversation
 * filed it, and how to hand that conversation's composer the words.
 */
export interface FollowUp {
  /** The filer's name, as the button says it. */
  name: string;
  /** Close the popup, open the filer's conversation, and add `text` to its composer, unsent. */
  start: (text: string) => void;
}

/** What a follow-up puts in the filer's composer: the task by its title, and room for what to do next. */
const followUpText = (task: CodingBoardTask) => `Follow up on "${task.title}": `;

/** The open popup, live: it reads what it shows by itself, so it stays current while the work goes on. */
export function PopupView({ popup, nameOf, lookOf, isCoding, filer, workers = [], followUp, onClose, onMissing, onOpen }: {
  popup: Popup;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  isCoding: (id: string) => boolean;
  /** The teammate whose conversation filed the task, when it is on the roster: a failed or cancelled coding task can be re-run on another of its coders. */
  filer?: RosterEntry;
  workers?: readonly RosterEntry[];
  /** For a task popup, who filed it, to ask for a follow-up once it ended; absent when its conversation isn't on the roster. */
  followUp?: FollowUp;
  onClose: () => void;
  /** A task popup's conversation holds no such task, once its tasks are read: a link to a task that is gone. */
  onMissing?: () => void;
  /** Open another popup in this one's place: an earlier task of the same run, from its line. */
  onOpen?: (next: Popup) => void;
}) {
  // Keyed by sheet and item: another never inherits this one's error boundary or state.
  if (popup.kind === "sheet") return <SheetPopup key={JSON.stringify([popup.sheet, popup.item])} sheet={popup.sheet} item={popup.item} onClose={onClose} />;
  return popup.kind === "task" ? (
    // Keyed by conversation: a switch never judges the task against the last conversation's rows.
    <TaskPopup key={popup.sessionId} popup={popup} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding} filer={filer} workers={workers} followUp={followUp} onClose={onClose} onMissing={onMissing} onOpen={onOpen} />
  ) : (
    <MessagePopup popup={popup} nameOf={nameOf} lookOf={lookOf} onClose={onClose} />
  );
}

/**
 * A plugin's sheet, drawn as a task's sheet is: over the conversation, which blurs behind it, and
 * docked beside the panel while the panel shows the `SheetItem` that opened it for `item`. The
 * fill is drawn with `WorkstationSheetProps`.
 */
function SheetPopup({ sheet, item, onClose }: { sheet: string; item: string | undefined; onClose: () => void }) {
  const { settled, fills } = useUiSlot(WORKSTATION_KIT, "sheets");
  const anchored = useSheetAnchored(sheet, item);
  const links = useFillLinks();
  const props = useMemo(() => ({ ...links, ...(item === undefined ? {} : { item }) }) satisfies WorkstationSheetProps, [links, item]);
  const fill = fills.find((f) => f.key === sheet);
  const title = fill?.title ?? sheet;
  return (
    <SessionOverlay variant="sheet" docked={anchored} label={title} title={title} onClose={onClose}>
      {fill !== undefined ? (
        <UiFill fill={fill} where={`${WORKSTATION_KIT}.sheets`} props={props} />
      ) : settled ? (
        <p className="text-sm text-muted-foreground">No sheet "{sheet}" is installed.</p>
      ) : null}
    </SessionOverlay>
  );
}

/**
 * A task's run session and its result (or, done with none written, a line
 * saying so). Every action on it stays out of the scrolling body: the
 * header's menu holds **Abandon task…** while it is open, and the pinned foot
 * holds the rest, Release while held, Retry and a Re-run per other coder
 * the conversation can hand work to, once it failed or was cancelled. A Re-run
 * files the task again for that coder. The board decides each; the buttons show its words.
 *
 * Its foot holds one compose box: while the task is open it steers it; while
 * a coding run waits for your review it is the review's note, beside Request
 * changes, the ways to land the work and Done (`ReviewFooter`), and the review
 * itself leads the body (`ReviewBody`), the run's steps folded under it.
 */
function TaskPopup({ popup, nameOf, lookOf, isCoding, filer, workers, followUp, onClose, onMissing, onOpen }: {
  popup: Extract<Popup, { kind: "task" }>;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  isCoding: (id: string) => boolean;
  filer: RosterEntry | undefined;
  workers: readonly RosterEntry[];
  followUp?: FollowUp;
  onClose: () => void;
  onMissing?: () => void;
  onOpen?: (next: Popup) => void;
}) {
  const actions = useTaskActions(popup.sessionId);
  // Docked beside the panel while the panel shows this task.
  const anchored = useTaskAnchored(popup.sessionId, popup.taskId);
  // The popup's own read of the board: every row, and this task's with its answer.
  const detail = useTaskDetail(popup.sessionId, popup.taskId);
  // Until that read holds the task, the conversation's board read: the panel's own watch (same view, same input), so it
  // shares that read and, once the popup's own read lands, polls nothing more. Its task names the run session, so the run's
  // history is read alongside the popup's read rather than after; while that read has failed, it draws the task, without its answer.
  const board = useTasks(detail.value === undefined ? popup.sessionId : undefined);
  const listed = board.value?.find((t) => t.id === popup.taskId);
  const tasks = detail.value ?? (detail.stale ? board.value : undefined);
  const task = tasks?.find((t) => t.id === popup.taskId);
  const missing = tasks !== undefined && task === undefined;
  useEffect(() => {
    if (missing) onMissing?.();
  }, [missing, onMissing]);
  const work = useTaskWork(task, listed?.run?.sessionId, useLineRenderers());
  // A review waits on you, and its body isn't read yet (the task's own read, or its run's history): the review's shape
  // holds its place, never the hold's prompt, which is for a run whose history holds no review.
  const known = task ?? listed;
  const reviewLoading = known !== undefined && waitsFor(known) === "review" && (task === undefined || !work.loaded);
  const { client, pollIntervalMs, connection } = useAppClient();
  // FIX-2901: the user's routines, the panel's same live read, for whether anything checks the pull request it waits on.
  const routines = useView(routinesView, {}, { client, pollIntervalMs, enabled: task !== undefined && waitsOnPullRequest(task) }).value;
  const follows = useMemo(() => (routines === undefined || task === undefined ? undefined : followsOfTask(routinesOfView(routines), task.id)), [routines, task?.id]);
  // A changed file's diff, read when the review's Files list opens it; one reader per run.
  const loadPatch = useMemo(() => runPatchReader(client, task), [client, task?.id, task?.run?.sessionId, task?.runFlow]);
  const readImage = useMemo(() => imageReader(connection), [connection]);
  // "Changes so far" open while the run works, kept here so it survives re-renders and opens the review's Files list.
  const [changesOpen, setChangesOpen] = useState(false);
  // The task's own steps; the report shown on top, and each earlier round's, are left for their place (`useTaskWork`).
  const steps = work.lines;
  // The tasks before this one that ran in the same run session (a follow-up's), each one line opening its own popup.
  // The board lists a conversation's tasks oldest first (`useTasks`), so the ones before it in the list came first.
  const at = task === undefined ? -1 : (tasks?.indexOf(task) ?? -1);
  const earlier = at <= 0 || task?.run?.sessionId === undefined ? [] : tasks!.slice(0, at).filter((t) => t.run?.sessionId === task.run!.sessionId);
  const to = task === undefined ? "" : workerOf(task);
  const coding = task !== undefined && isCoding(to);
  const line = task ? taskLine({ title: task.title, to }, coding, nameOf) : "Task";
  // A teammate's task carries its look; a coding task is nobody's.
  const harness = task === undefined ? undefined : harnessOf(task);
  const on = task === undefined ? undefined : runsOn({ harness, model: modelOf(task) });
  // A coding task's tile already says it is one, so its title is the task's own; the dialog's name keeps the whole line.
  const title = task && !coding ? <Titled look={lookOf(to)} line={line} /> : (task?.title ?? line);
  // A coding task says what it starts on from the moment it is filed, before its run reports anything.
  // Until its own read answers, nothing is known of it: loading, or a read that failed, never "Not started yet."
  const starting =
    tasks === undefined
      ? detail.stale
        ? `This task couldn't be loaded${detail.failure === undefined ? "." : `: ${detail.failure}`}`
        : "Loading…"
      : missing
        ? "This task isn't here any more."
      : task?.run?.sessionId !== undefined && !work.loaded
        ? "Loading…"
        : harness !== undefined && coding
        ? `Starting on ${harness}…`
        : task?.run?.sessionId
          ? "Starting…"
          : "Not started yet.";
  // A coding task's re-runs, one per other coder this conversation can hand work to: the board takes no other.
  const coders = useDelegates(coding ? filer : undefined, popup.sessionId, workers).list?.filter((w) => takesTasks(w) && w.id !== to) ?? [];
  const rerun: TaskRerunOption[] =
    task === undefined || !coding ? [] : coders.map((w) => ({ label: coderLabel(w), run: () => actions.rerun(task, w.id) }));
  // A verdict you gave here stays in the feed, after the steps it was given over.
  // Each is kept with the task and run it was given on: Back can move this popup to another task, and a run's steps can be read again.
  const [given, setGiven] = useState<readonly Decision[]>([]);
  const run = `${task?.id}:${task?.run?.sessionId}`;
  const decided = (answer: ReviewAnswer) => setGiven((all) => [...all, { id: `decision-${all.length}`, run, after: steps.length, text: decisionLine(answer) }]);
  const decisions = placeDecisions(given.filter((d) => d.run === run), steps.length);
  // What sits between the steps: each verdict given here, and each earlier round's line, in order.
  const marks = [
    ...work.rounds.map((round) => ({ key: `round-${round.n}`, after: Math.min(round.after, steps.length), node: <RoundLine n={round.n} review={round.review} /> })),
    ...decisions.map((d) => ({
      key: d.id,
      after: d.after,
      node: (
        <p data-step="decision" className="font-mono text-xs whitespace-pre-wrap text-muted-foreground">
          {d.text}
        </p>
      ),
    })),
  ].sort((a, b) => a.after - b.after);
  const waiting = task === undefined ? undefined : waitsFor(task);
  const status = task === undefined ? undefined : taskStatus(task);
  // What waits on you is held below the feed, which opens on the latest step, so it can't scroll out of view.
  const pinned = task && waiting === "question" ? <QuestionPopup task={task} answer={actions.answer} /> : null;
  const pullRequestOpen = task !== undefined && waitsOnPullRequest(task);
  // The task's pull requests, each from its run session's record, which the board's row carries: the meta line links them.
  // The row names them by number alone, so every recorded one of that number draws, each with its own link.
  // While its run waits on one (PR open, in the status), the compose at the foot wakes it to check for a merge.
  const prNumbers = new Set((task?.pullRequests ?? []).flatMap((n) => (n === null ? [] : [n])));
  const recorded = task === undefined ? [] : teammatePullRequests([task]);
  const pullRequests = [...prNumbers].flatMap((number): { number: number; url: string | null }[] => {
    const found = recorded.filter((pr) => pr.number === number);
    return found.length > 0 ? found : [{ number, url: null }];
  });
  const answer = task?.detail?.answer ?? undefined;
  // The compose box's words, kept per task: Back can move the popup to another, and a send that ends after
  // the move clears only its own task's words.
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const words = drafts[popup.taskId] ?? "";
  const setWords = (text: string) => setDrafts((all) => ({ ...all, [popup.taskId]: text }));
  // A coding run's review leads the body; one it can't read leaves the foot with the hold's prompt.
  const review = task && waiting === "review" ? work.review : undefined;
  // The checks the harness ran on this run: its last review stop's, only when that stop is the current run's, so a retry
  // never shows the last attempt's: the request it stopped in is the run's.
  const recordedChecks = task?.run?.requestId !== undefined && work.reviewRequest === task.run.requestId ? (work.review?.checks ?? null) : null;
  const total = tokenTotal(task?.spend);
  const spent = total === undefined ? undefined : `${total} tokens`;
  // The current attempt's time, stopped where it began to wait on you; the live line counts only its reply.
  const stale = useStale(popup.sessionId) || detail.stale || board.stale;
  const now = useNow(undefined, status === "running");
  // The live line describes this run, not a descendant that may still be working.
  const runStanding = task === undefined ? undefined : taskStanding({ ...task, filedWork: null }, now, { stale });
  const totalMs = status === "running" && task !== undefined ? attemptRunningMs(task, now) : undefined;
  // The header's status, read once: its words, and the pill's tone and mark.
  const badge: { label: ReactNode; tone: "neutral" | "info" | "success"; icon?: ReactNode } =
    // What waits on you is the highlighter's pill (`styles.css` reads `data-needs-you`); everything else keeps the overlay's tones.
    waiting === "review"
      ? { label: <span data-needs-you>Needs your review</span>, tone: "info" }
      : waiting === "question"
        ? { label: <span data-needs-you>Waiting on you</span>, tone: "info" }
        : pullRequestOpen
          ? { label: "PR open", tone: "success", icon: <GitPullRequestArrowIcon aria-hidden /> }
          : { label: status, tone: "neutral" };
  const hold = task === undefined ? undefined : holdOf(task);
  // Release, Retry and Re-run; Cancel is the header menu's Abandon task….
  const taskButtons = task === undefined ? null : <TaskActions key={`${task.id}:actions`} id={task.id} status={task.status} held={waitsForRelease(task)} actions={actions} rerun={rerun} cancel={false} />;
  const answering =
    task && waiting === "review" ? (
      <ReviewFooter
        key={task.id}
        review={review}
        loading={reviewLoading}
        {...(review === undefined && !reviewLoading && hold?.ask.prompt ? { prompt: hold.ask.prompt } : {})}
        words={words}
        setWords={setWords}
        answer={async (verdict) => {
          // The board can reach a newer round before the run's feed draws it: a verdict then would approve work
          // nobody on this screen has seen. With no review read, the hold's own prompt shows, so it is the round.
          if (review !== undefined && work.reviewStop !== hold?.id) throw new Error("This task has a newer review than the one shown. Look it over before you answer.");
          await actions.answer(task, verdict);
          decided(verdict);
        }}
        unanswerable={hold?.unanswerable ?? null}
        holdId={hold?.id ?? null}
      />
    ) : pinned !== null ? (
      pinned
    ) : task && OPEN.has(task.status) ? (
      <SteerCompose
        key={task.id}
        words={words}
        setWords={setWords}
        steer={(message) => actions.steer(task.id, message)}
        placeholder={pullRequestOpen ? PULL_REQUEST_HINT : undefined}
        quickReplies={pullRequestOpen ? PULL_REQUEST_REPLIES : undefined}
      />
    ) : null;
  const footer = taskButtons === null && answering === null ? null : (
    <div className="flex flex-col gap-2">
      {taskButtons}
      {answering}
    </div>
  );
  const feed = (
    <>
      {/* The result comes first, once: the steps below hold how it got there. */}
      {task && (answer || task.landed) ? (
        // The left edge takes the task's colour from the lab's one reader of it; the words keep the body colour.
        // The region is already named Result, so its visible heading is hidden from the accessibility tree.
        <section
          aria-label="Result"
          data-step="result"
          data-tone={taskPresentation(task).word}
          className={cn("flex flex-col gap-3 rounded-lg border border-l-2 border-border border-l-current bg-card px-4 py-4 shadow-(--shadow-card)", taskPresentation(task).tone)}
        >
          <h3 aria-hidden className="font-mono text-xs font-medium tracking-[0.08em] text-text-3 uppercase">
            Result
          </h3>
          <div data-result-answer className="flex flex-col gap-3 text-foreground">
            {/* Only a coding task's answer is a run's report; a teammate's with the same headings is its own Markdown. */}
            <CompactReport report={coding ? task.report : null} checks={coding ? recordedChecks : null} answer={answer} />
            {task.detail?.answerCut ? <p className="text-xs text-text-3">The answer is longer than this; only its first 20,000 characters show.</p> : null}
            {task.landed == null ? null : task.landed.kind === "pull-request" && safePullRequestUrl(task.landed.url) === null ? (
              // The shared line links whatever address it is handed, so a pull request elsewhere is named here instead.
              <p data-landed={task.landed.kind} className="mt-1 text-xs">{landedLabel(task.landed, task.landed.state)}</p>
            ) : (
              <LandedOutcome landed={task.landed} />
            )}
          </div>
        </section>
      ) : task && status === "done" ? (
        // Done with nothing written is not a plain success: say so, where the result would be.
        <section aria-label="No result" data-step="no-result" className="rounded-lg border border-border bg-card px-4 py-3 text-sm">
          {coding ? "The coding task" : nameOf(to)} finished without writing a result. Its steps below show what it did.
        </section>
      ) : null}
      {/* Whether anything checks the pull request it waits on, and when it last did; unsaid until the routines are read. */}
      {pullRequestOpen && follows !== undefined ? (
        <p data-step="pull-request-check" className="font-mono text-xs text-text-3">
          <PullRequestCheckLine follows={follows} />
        </p>
      ) : null}
      {/* What a coding task's run changed, what it ran and how long it took, without opening a step. */}
      {task && coding ? <TaskSummary task={task} steps={steps} /> : null}
      {task && coding && work.plan !== undefined && work.plan !== null ? (
        <PlanChecklist plan={work.plan} running={status === "running"} />
      ) : null}
      {task && status !== "running" ? <TaskOutcomeActions task={task} followUp={followUp} /> : null}
      {/* What a coding task's runs spent, in and out apart, with the vendor's charge when it reported one. */}
      {task?.spend && coding ? (
        <div data-task-spend>
          <Spend spend={{ ...task.spend, model: modelOf(task) ?? null }} split className="text-xs" />
        </div>
      ) : null}
      {/* Why it failed, or the reason it was cancelled with, as an error. How the run got there is below. */}
      {task?.error ? (
        <section aria-label="Error" role="alert" data-step="error" className="flex flex-col gap-1 rounded-lg border border-destructive/40 bg-(--redbg) px-3 py-2 text-sm text-destructive">
          <ErrorBody message={task.error} />
        </section>
      ) : null}
      {earlier.map((t) => (
        <EarlierTaskLine key={t.id} title={t.title} {...(onOpen ? { open: () => onOpen({ kind: "task", sessionId: popup.sessionId, taskId: t.id }) } : {})} />
      ))}
      {steps.length === 0 ? <Steps lines={steps} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding} empty={starting} /> : null}
      {/* What a coding run started on, from its task, once it has reported a line. */}
      {coding && harness !== undefined && steps.length > 0 ? (
        <div data-step="harness" className="font-mono text-xs text-muted-foreground">
          Started on {harness}
        </div>
      ) : null}
      {[...marks, undefined].map((mark, i) => {
        const shown = steps.slice(marks[i - 1]?.after ?? 0, mark?.after);
        return (
          <Fragment key={mark?.key ?? "latest"}>
            {shown.length === 0 ? null : <Steps lines={shown} nameOf={nameOf} lookOf={lookOf} isCoding={isCoding} empty="" />}
            {mark?.node ?? null}
          </Fragment>
        );
      })}
      {/* The live line ends the feed while it runs: until its first step, the line above says it is starting; a task waiting on you isn't working. */}
      {task && task.status !== "queued" && runStanding === "running" && holdOf(task) === undefined && !pullRequestOpen && task.run?.sessionId !== undefined && steps.length > 0 ? (
        // The timer holds the line's end: the words change with every command, and it would jump with them.
        <div className="[&_[data-testid=run-timer]]:ml-auto">
          <StreamingIndicator message={workingStatus({ ...work.working, note: task.statusNote })} since={work.replyStartedAt} />
        </div>
      ) : null}
    </>
  );
  return (
    <SessionOverlay
      variant="sheet"
      docked={anchored}
      label={line}
      title={title}
      icon={coding ? <SquareTerminalIcon className="size-[18px]" /> : undefined}
      meta={
        coding ? (
          <RunMeta
            {...(review ? { review } : {})}
            loading={reviewLoading}
            {...(on === undefined ? {} : { on })}
            {...(spent === undefined ? {} : { tokens: spent })}
            {...(totalMs === undefined ? {} : { total: elapsedText(totalMs) })}
            {...(pullRequests.length > 0 ? { pullRequests } : {})}
          />
        ) : undefined
      }
      status={badge.label}
      statusTone={badge.tone}
      {...(badge.icon ? { statusIcon: badge.icon } : {})}
      {...(task !== undefined && OPEN.has(task.status) ? { actions: <TaskMenu key={task.id} id={task.id} cancel={actions.cancel} /> } : {})}
      onClose={onClose}
      footer={footer}
    >
      {reviewLoading ? (
        <ReviewSkeleton />
      ) : task && review ? (
        <>
          <ReviewLead key={hold?.id}>
            <ReviewBody review={review} onDraft={(request) => setWords(appendRequest(words, request))} filesOpen={changesOpen} readImage={readImage} {...(loadPatch ? { loadPatch } : {})} {...(followUp ? { onFollowUp: (note: string) => followUp.start(`${followUpText(task)}${note}`) } : {})} />
          </ReviewLead>
          <Fold data-run-steps label="How it got there">
            <div className="flex flex-col gap-3">{feed}</div>
          </Fold>
        </>
      ) : task && coding ? (
        <>
          <RunningChanges task={task} open={changesOpen} onOpenChange={setChangesOpen} />
          {feed}
        </>
      ) : (
        feed
      )}
    </SessionOverlay>
  );
}

/** The board statuses a task can still be steered in. */
const OPEN = new Set(["queued", "running", "waiting"]);

/** What Abandon task… asks before it cancels: what it stops, what it keeps, and what goes with it. */
export const ABANDON_CONFIRM =
  "Stops the run and closes the task as abandoned. The branch and any PR stay as they are. Tasks waiting on it are cancelled too.";

/**
 * The header's menu (…) on an open task: **Abandon task…**, which asks once
 * ({@link ABANDON_CONFIRM}) before the board's cancel. A refusal shows in the
 * menu, in the board's words; once the task is cancelled the menu is gone.
 * The open menu sits in a dialog, so the popup leaves Esc to it: Esc closes
 * the menu (or its confirm) and focus goes back to the … button.
 */
function TaskMenu({ id, cancel }: { id: string; cancel: TaskActionCalls["cancel"] }) {
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const shut = () => {
    setOpen(false);
    setConfirming(false);
  };
  // A press outside closes it.
  useEffect(() => {
    if (!open) return;
    const away = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) shut();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const abandon = async () => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await cancel(id);
      shut();
    } catch (error) {
      setRefusal(errorText(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div
      ref={root}
      className="relative"
      // A Tab away closes it. Only a move to somewhere else counts: a click doesn't focus a button in Safari, so a
      // blur with nowhere to go is left to the outside-pointerdown check, or it would close before the click lands.
      onBlur={(event) => open && event.relatedTarget !== null && !root.current?.contains(event.relatedTarget as Node) && shut()}
    >
      <button
        ref={more}
        type="button"
        aria-label="More for this task"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? shut() : (setRefusal(null), setOpen(true)))}
        className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <EllipsisIcon aria-hidden className="size-4" />
      </button>
      {open ? (
        <div
          role="dialog"
          aria-label={confirming ? "Abandon task?" : "Task"}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            event.stopPropagation();
            shut();
            more.current?.focus();
          }}
          className="absolute top-full right-0 z-20 mt-1 w-72 rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)"
        >
          {confirming ? (
            <div data-abandon-confirm className="flex flex-col gap-2 px-2.5 py-2 text-sm">
              <p>{ABANDON_CONFIRM}</p>
              <div className="flex justify-end gap-2">
                <button type="button" autoFocus disabled={busy} onClick={shut} className="h-8 rounded-md border border-border-strong px-3 text-sm font-medium hover:bg-accent disabled:opacity-50">
                  Keep it
                </button>
                <button type="button" disabled={busy} onClick={() => void abandon()} className="h-8 rounded-md border border-danger px-3 text-sm font-semibold text-danger hover:bg-accent disabled:opacity-50">
                  {busy ? "Abandoning…" : "Abandon task"}
                </button>
              </div>
            </div>
          ) : (
            <div role="menu" aria-label="Task">
              <button
                type="button"
                role="menuitem"
                autoFocus
                onClick={() => setConfirming(true)}
                className="flex w-full rounded-md px-2.5 py-1.5 text-left text-sm text-danger hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              >
                Abandon task…
              </button>
            </div>
          )}
          {refusal === null ? null : (
            <p role="alert" data-testid="task-menu-refusal" className="px-2.5 pb-2 text-xs text-destructive">
              {refusal}
            </p>
          )}
        </div>
      ) : null}
    </div>
  );
}

/** The review, brought into view once as it arrives: the feed under it opens on its latest step. */
function ReviewLead({ children }: { children: ReactNode }) {
  const lead = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const frame = requestAnimationFrame(() => lead.current?.scrollIntoView?.({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, []);
  return <div ref={lead}>{children}</div>;
}

/** A line's look: one line in a card, the same as a fold's. */
const LINE = "flex w-full items-center gap-2 px-3.5 py-2.5 text-left text-base text-text-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/** An earlier round of the run, one line that unfolds in place to that round's report, compact, read from its review stop. */
function RoundLine({ n, review }: { n: number; review: ReviewDetail }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={`Round ${n} report`} data-round={n} className="rounded-lg border border-border bg-card">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={LINE}>
        <ChevronRightIcon aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        Round {n} report
      </button>
      {open ? (
        <div className="border-t border-border px-3.5 py-3">
          <CompactReport report={review.report} checks={review.checks} answer={review.answer} />
        </div>
      ) : null}
    </section>
  );
}

/** An earlier task of the same run, one line that opens that task's own popup, so its steps are never drawn twice. */
function EarlierTaskLine({ title, open }: { title: string; open?: () => void }) {
  const words = `Earlier in this run: ${title}`;
  return (
    <div data-earlier-task className="rounded-lg border border-border bg-card">
      {open === undefined ? (
        <p className={LINE}>{words}</p>
      ) : (
        <button type="button" onClick={open} className={LINE}>
          <ArrowUpRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{words}</span>
        </button>
      )}
    </div>
  );
}

/** How many file chips show before the rest fold into "+N more". */
const CHIPS_SHOWN = 8;

/** "Edited 2 files · ran 5 commands · 2m 14s", and a chip per file the run recorded, named by its file name. */
function TaskSummary({ task, steps }: { task: CodingBoardTask; steps: readonly ItemLine[] }) {
  const files = useRecordedFiles(task) ?? null;
  // One per path (a steer or a review's changes record the path again), and only a path an edit landed on:
  // one whose every attempt failed was tried, not edited.
  const rows = [...new Map((files?.rows ?? []).filter((row) => row.applied !== 0).map((row) => [row.path, row])).values()];
  // A retry runs in the same session: only this run's commands.
  const line = runSummaryLine({
    files: files === null ? null : { count: rows.length, truncated: files.truncated },
    commands: commandsRun(steps, task.run?.requestId),
    durationMs: attemptDurationMs(task),
  });
  if (line === "") return null;
  const shown = rows.slice(0, CHIPS_SHOWN);
  const more = rows.length - shown.length;
  return (
    <div data-task-summary className="flex flex-col gap-1.5">
      <p data-summary-line className="font-mono text-xs text-text-3">
        {line}
      </p>
      {shown.length === 0 ? null : (
        <ul aria-label="Files changed" className="flex flex-wrap gap-1">
          {shown.map(({ path }) => (
            <li key={path} title={path} data-file-chip className="rounded-md border border-border bg-surface-raised/50 px-1.5 py-0.5 font-mono text-xs text-text-2">
              {path.split("/").filter((part) => part !== "").pop() ?? path}
            </li>
          ))}
          {more > 0 ? <li className="px-1 py-0.5 font-mono text-xs text-muted-foreground">+{more} more</li> : null}
        </ul>
      )}
    </div>
  );
}

/** Once a task ended: Copy its result (else its error), and ask the worker that filed it to follow up. */
function TaskOutcomeActions({ task, followUp }: { task: CodingBoardTask; followUp?: FollowUp }) {
  const text = task.detail?.answer ?? task.error ?? undefined;
  const { copied, copy } = useCopy();
  if (text === undefined && followUp === undefined) return null;
  const button = "h-7 rounded-md border border-border-strong px-2.5 text-xs font-medium text-text-2 hover:bg-surface-raised hover:text-foreground";
  return (
    <div data-outcome-actions className="flex flex-wrap gap-1.5">
      {text === undefined ? null : (
        <button type="button" onClick={() => void copy(text)} className={button}>
          {copied ? "Copied" : "Copy"}
        </button>
      )}
      {followUp === undefined ? null : (
        <button type="button" onClick={() => followUp.start(followUpText(task))} className={button}>
          Ask {followUp.name} to follow up
        </button>
      )}
    </div>
  );
}

/** A review verdict given in this popup on one task's run (`run`), placed after the steps it was given over (`after` of them). */
type Decision = { id: string; run: string; after: number; text: string };

/** Each verdict no earlier than the one before it and no later than the steps there are now, so no step is drawn twice. Exported for its test. */
export const placeDecisions = (decisions: readonly Decision[], count: number): Decision[] => {
  let at = 0;
  return decisions.map((d) => ({ ...d, after: (at = Math.min(count, Math.max(at, d.after))) }));
};

/**
 * "Accepted", naming the way to land when the accept asked for one ("Accepted: open pull request"), or
 * "Asked for changes: …" with the words sent. The line records what was asked, not that it landed: a landing
 * that fails asks again, so a retry reads as another attempt at that way, not a second approval.
 */
const decisionLine = (answer: ReviewAnswer) =>
  answer.verdict !== "accepted"
    ? `Asked for changes: ${answer.words}`
    : answer.land === undefined
      ? "Accepted"
      : `Accepted: ${answer.land === "pull-request" ? "open pull request" : "merge locally"}`;

/** A question the task's run asked you, with a box for your answer; the run goes on with it. */
function QuestionPopup({ task, answer }: { task: CodingBoardTask; answer: (task: CodingBoardTask, answer: { text: string }) => Promise<void> }) {
  const [words, setWords] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hold = holdOf(task);
  const unanswerable = hold?.unanswerable ?? null;
  const send = async () => {
    const text = words.trim();
    if (text === "" || pending) return;
    setPending(true);
    setError(null);
    try {
      await answer(task, { text });
      setWords("");
    } catch (failed) {
      setError(errorText(failed));
    } finally {
      setPending(false);
    }
  };
  return (
    // A normal card: the highlighter is only its small pill.
    <section aria-label="Waiting on you" data-step="question" className="rounded-lg border border-border bg-card px-3.5 py-3 text-base shadow-(--shadow-card)">
      <div className="flex items-center gap-2 font-semibold">
        <span className="rounded-full bg-attention px-1.5 font-mono text-xs leading-4 font-semibold text-attention-foreground">Needs you</span>
        Waiting on you
      </div>
      {hold?.ask.prompt ? (
        <div className="mt-0.5">
          <MarkdownText compact text={hold.ask.prompt} />
        </div>
      ) : null}
      {unanswerable !== null ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{unanswerable}</p>
      ) : (
        <div className="mt-2 flex flex-col gap-1.5">
          <textarea
            aria-label="Your answer"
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
          <div>
            <button
              type="button"
              disabled={pending || words.trim() === ""}
              onClick={() => void send()}
              className="rounded-md border border-border-strong px-3 py-1 text-xs font-semibold hover:bg-accent disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-ring"
            >
              Answer
            </button>
          </div>
          {error === null ? null : (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** One message: what was sent, what the worker that read it did, and its reply. */
function MessagePopup({ popup, nameOf, lookOf, onClose }: {
  popup: Extract<Popup, { kind: "message" }>;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  onClose: () => void;
}) {
  // The message's row says where it was delivered, a task's session included, and whether it was answered.
  const talk = useTalk(popup.to, [popup.messageId]) ?? [];
  const { client } = useAppClient();
  const feed = useSessionFeed(talk.find((m) => m.id === popup.messageId)?.toSession, { client });
  const renderers = useLineRenderers();
  const steps = useMemo(() => exchangeOf(conversationLines(feed?.items ?? [], [], { renderers }), popup.messageId), [feed?.items, popup.messageId, renderers]);
  const to = nameOf(popup.to);
  const line = `Messaged ${to}`;
  return (
    <SessionOverlay variant="modal" label={line} title={<Titled look={lookOf(popup.to)} line={line} />} status={answerIn(talk, popup.messageId)} statusTone="neutral" onClose={onClose}>
      <p className="font-mono text-xs text-muted-foreground">
        {nameOf(popup.from)} → {to}
      </p>
      <Steps lines={steps} nameOf={nameOf} lookOf={lookOf} empty={`${popup.text}\n\n${to} hasn't read it yet.`} />
    </SessionOverlay>
  );
}

/** A popup's title with the teammate's icon in front. */
function Titled({ look, line }: { look: Look; line: string }) {
  return (
    <span className="flex items-center gap-2">
      <Avatar look={look} size="sm" />
      {line}
    </span>
  );
}

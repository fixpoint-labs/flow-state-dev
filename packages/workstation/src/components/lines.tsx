/**
 * How the lab draws a conversation's lines: React's conversation model
 * (`conversationLines`) decides what each line is, and the UI registry's
 * `conversation-lines` and `workforce-lines` components draw it, configured by
 * the screen's line context. The lab keeps only what is its own: your lines
 * and the worker's answers as bubbles (a task's brief folded over them), and
 * a filed task as its live card, from the board's task once that is read,
 * and Plugin Manager's draft card, where its turn offers it and under the
 * card of the task the conversation filed for it.
 *
 * A teammate shows by its name and avatar; the worker coding tasks run on
 * shows as a coding task, under a gear ({@link linesNames}). Outside a
 * conversation (a popup) the lines draw with no action.
 */
import { CheckIcon, CopyIcon, MinusIcon, XIcon } from "lucide-react";
import { createContext, memo, useContext, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import type { DataItem, FileContent, MessageItem, SuspensionItem, ToolOutputItem } from "@flow-state-dev/core/items";
import { suspendForUserKindOf } from "@flow-state-dev/core/types";
import { CLAUDE_CODE_LOADED, readClaudeCodeLoaded } from "@flow-state-dev/claude-code/browser";
import { codingBoardViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { ItemsRenderer, useFlowContext, useSessionFeed, useView, type ItemLine, type RendererRegistry } from "@flow-state-dev/react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  TASK_RESULT_DATA_TYPE,
  rosterView,
  type FiledTaskValue,
  type ReceivedMessageValue,
  type RosterEntry,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
// The provider and not the app's index: the read model draws its lines with this registry.
import { UiRenderers } from "@flow-state-dev/app/react";
import { useAppClient } from "../app/provider";
import type { Look } from "../lib/looks";
import { PLUGIN_CHANGE_DATA_TYPE, PLUGIN_MANAGER_WORKER, PLUGIN_DRAFT_DATA_TYPE } from "../lib/plugin-draft";
import { movedLine } from "../lib/model-moves";
import { OUTSIDE_TEXT, readOutsideTextNotice } from "../lib/outside-text";
import { landedLabel, safePullRequestUrl, teammatePullRequests } from "../lib/pull-requests";
import { takesTasks } from "../lib/roster";
import { workerOf } from "../lib/task";
import { useStale } from "../lib/use-watch";
import { Avatar } from "./Avatar";
import { SuspensionCard } from "@flow-state-dev/ui/components/suspension-card.tsx";
import { ApprovalLine, CompactSteps, conversationLineRenderers, useLineContext, type LineContextValue } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { MessageFiles } from "@flow-state-dev/ui/components/message.tsx";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { FoldTrigger, withBrief, workforceLineRenderers } from "@flow-state-dev/ui/components/workforce-lines.tsx";
import { PluginChangeCard } from "./PluginChangeCard";
import { PluginDraftCard } from "./PluginDraftCard";
import { PullRequestLink } from "./PullRequestLink";
import { REPLY_BUTTON, ReplyButtons } from "./ReplyButtons";
import { TaskCard } from "./TaskCard";
import { CompactReport } from "./task-parts";
import {
  WorkerReplyCollapsibleBody,
  WorkerReplyStaticBody,
  WORKER_REPLY_PREVIEW_FADE,
  fitsWorkerReplyPreview,
  workerReplyTextOf,
} from "./worker-reply-body";
import { useCopy } from "../lib/use-copy";
import { cn } from "../lib/utils";
import { Collapsible, CollapsibleContent } from "./ui/collapsible";

/**
 * The names and avatars the lines show: a teammate's own, and the worker
 * coding tasks run on as a coding task under a gear, since its results are
 * the task's, not a teammate's.
 */
export function linesNames(nameOf: (id: string) => string, lookOf: (id: string) => Look, isCoding: (id: string) => boolean): Pick<LineContextValue, "nameOf" | "avatarOf"> {
  return {
    nameOf: (id) => (isCoding(id) ? "Coding task" : nameOf(id)),
    avatarOf: (id): ReactNode =>
      isCoding(id) ? (
        <span aria-hidden className="shrink-0 text-muted-foreground">
          ⚙
        </span>
      ) : (
        <Avatar look={lookOf(id)} size="sm" />
      ),
  };
}

/** A message's words: its text parts, joined. */
export const textOf = (item: MessageItem): string => item.content.map((part) => ("text" in part && typeof part.text === "string" ? part.text : "")).join("");

/** The files a message carries: its `file` parts, references to the stored bytes. */
export const filesOf = (item: MessageItem): FileContent[] => item.content.filter((part): part is FileContent => part.type === "file");

/** A line's clock time, "3:56 PM", in the reader's locale; nothing for a line with no time. */
function clockTime(ts: number | undefined): string | undefined {
  if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) return undefined;
  return new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * Lines drawn in a popup: a run's or a worker's own work, whose Markdown is drawn compact
 * (`MarkdownText compact`). A conversation's messages keep their document headings.
 */
export const InPopup = createContext(false);

/** What sits under a message in the space below it, shown while it is pointed at; in the flow, always there, where nothing hovers. */
const ON_POINT = "absolute top-full pt-1 opacity-0 transition-opacity pointer-coarse:static pointer-coarse:pt-0 pointer-coarse:opacity-100";

/** What you said, and what the worker said. */
function MessageLine({ item, line }: { item: MessageItem; line?: ItemLine }) {
  const { readFile } = useLineContext();
  const compact = useContext(InPopup);
  if (line?.kind === "user") {
    const files = filesOf(item);
    const text = textOf(item);
    const at = clockTime(item.ts);
    return (
      <div className="group/mine relative flex flex-col items-end gap-1.5">
        {files.length > 0 ? <MessageFiles files={files} readFile={readFile} /> : null}
        {/* A line of files alone has no words to box. */}
        {text !== "" || files.length === 0 ? (
          <div className="max-w-[min(560px,85%)] rounded-xl bg-(--mine) px-4 py-2.5 text-base leading-[1.5] wrap-anywhere whitespace-pre-wrap text-(--on-mine)" data-entry="user">
            {text}
          </div>
        ) : null}
        {at === undefined ? null : (
          <time dateTime={new Date(item.ts).toISOString()} className={cn(ON_POINT, "right-1 group-hover/mine:opacity-100 font-mono text-xs text-text-3")} data-part="time">
            {at}
          </time>
        )}
      </div>
    );
  }
  const incomplete = line?.kind === "assistant" && line.incomplete === true;
  const text = textOf(item);
  const moved = movedLine(item.model);
  return (
    <div className="group/reply relative text-base leading-[1.6]" data-entry="assistant" data-incomplete={incomplete ? "true" : undefined}>
      <MarkdownText compact={compact} text={text} />
      {incomplete ? <span className="mt-1 block text-xs text-text-3">Incomplete</span> : null}
      {moved === undefined ? null : <span className="mt-1 block text-xs text-text-3" data-part="model-moved">{moved}</span>}
      {/* A popup's run has its own Copy for the result; a conversation's reply gets one each. */}
      {compact || text.trim() === "" ? null : (
        <div data-part="reply-buttons" className={cn(ON_POINT, "pointer-events-none right-0 z-10 -mt-1 flex flex-wrap items-center rounded-md border border-border bg-card p-0.5 group-hover/reply:pointer-events-auto group-hover/reply:opacity-100 focus-within:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:mt-1 pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:p-0")}>
          <CopyReply text={text} />
          {/* A half-written reply gets none, one whose run died and will run again included; one cut off for good is all there is of it. */}
          {incomplete || item.status !== "in_progress" ? <ReplyButtons replyId={item.id} text={text} /> : null}
        </div>
      )}
    </div>
  );
}

/** A reply's Copy: its Markdown to the clipboard. Shown on hover or focus, and always where there is no hover. */
function CopyReply({ text }: { text: string }) {
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      onClick={() => void copy(text)}
      aria-label={copied ? "Copied" : "Copy reply"}
      data-part="copy-reply"
      className={REPLY_BUTTON}
    >
      {copied ? <CheckIcon aria-hidden className="size-3" /> : <CopyIcon aria-hidden className="size-3" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/** A line's clock time in its header, or nothing for an item with no time. */
function LineTime({ ts }: { ts: number }) {
  const at = clockTime(ts);
  return at === undefined ? null : (
    <time dateTime={new Date(ts).toISOString()} className="shrink-0 font-mono text-xs text-text-3">
      {at}
    </time>
  );
}

/**
 * A message another teammate sent this one (`workforce:received`). A reply
 * to one this teammate sent is a quiet line (`ReplyLine`); any other is the
 * lab's report card (`ReportCard`): a header strip with the sender, a note
 * when the message asks for a reply, and its time, that folds the body
 * away; then the message. The registry's received line is the dashed
 * one-box look; the lab draws its own.
 */
function ReportLine({ item }: { item: DataItem }) {
  return (item.value as Partial<ReceivedMessageValue>).inReplyTo !== undefined ? <ReplyLine item={item} /> : <ReportCard item={item} />;
}

/** A message a teammate sent unprompted: the report card, its body folded when long. */
function ReportCard({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, avatarOf } = useLineContext();
  const value = item.value as Partial<ReceivedMessageValue>;
  const from = value.from ?? "";
  const text = workerReplyTextOf(value.text);
  const collapsed = !fitsWorkerReplyPreview(text);
  const [open, setOpen] = useState(false);
  const sender = nameOf(from);
  const sectionProps = {
    "aria-label": `From ${nameOf(from)}`,
    "data-line": "received",
    "data-from": from,
    "data-message-id": value.id ?? "",
    "data-collapsed-default": String(collapsed),
    className: "group/report relative w-full overflow-hidden rounded-xl border border-border bg-card",
  };

  const label = (
    <>
      {avatarOf?.(from) ?? null}
      <span className="font-semibold text-foreground">{nameOf(from)}</span>
      <span className="flex-1" />
      <LineTime ts={item.ts} />
    </>
  );
  const strip = "flex w-full items-center gap-2 px-3.5 py-2 text-left text-sm";
  // A long message's whole header is its fold's trigger: nothing in it is a control of its own.
  const header = collapsed ? (
    <FoldTrigger
      aria-label={open ? `Collapse message from ${sender}` : `Show full message from ${sender}`}
      className={cn(strip, "hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring")}
      data-part="label"
    >
      {label}
    </FoldTrigger>
  ) : (
    <div className={strip} data-part="label">
      {label}
    </div>
  );

  if (!collapsed) {
    return (
      <section {...sectionProps}>
        {header}
        <WorkerReplyStaticBody text={text} />
      </section>
    );
  }

  return (
    <Collapsible open={open} onOpenChange={setOpen} defaultOpen={false} asChild>
      <section {...sectionProps}>
        {header}
        <WorkerReplyCollapsibleBody text={text} open={open} fadeFromClass={WORKER_REPLY_PREVIEW_FADE.received} />
      </section>
    </Collapsible>
  );
}

/**
 * A reply to a message this teammate sent (`workforce:received` with
 * `inReplyTo`), as one quiet line: who replied and when. The teammate that
 * asked sums the reply up in its own words, so the line carries none of it;
 * the whole line unfolds it, as Markdown, for a reader who wants it.
 */
function ReplyLine({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, avatarOf } = useLineContext();
  const value = item.value as Partial<ReceivedMessageValue>;
  const from = value.from ?? "";
  const sender = nameOf(from);
  const text = workerReplyTextOf(value.text);
  const [open, setOpen] = useState(false);
  const opens = text.trim() !== "";
  const label = (
    <>
      {avatarOf?.(from) ?? null}
      <span className="min-w-0 truncate">
        <span className="font-medium text-text-2">{sender}</span> replied
      </span>
      <LineTime ts={item.ts} />
    </>
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        aria-label={`Reply from ${sender}`}
        data-line="received"
        data-from={from}
        data-message-id={value.id ?? ""}
        data-reply="true"
        className="w-full"
      >
        {opens ? (
          <FoldTrigger aria-label={open ? `Hide ${sender}'s reply` : `Show ${sender}'s reply`} className={cn(QUIET_LINE, "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring")}>
            {label}
          </FoldTrigger>
        ) : (
          <div className={QUIET_LINE}>{label}</div>
        )}
        <CollapsibleContent data-part="body" className={QUIET_BODY}>
          <MarkdownText compact text={text} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/** A line about something done rather than said, as a run of tool steps reads: words with no box, and a chevron right after them when it opens. */
const QUIET_LINE = "flex max-w-full items-center gap-2 rounded-sm text-left text-sm text-text-3 transition-colors";
/** What such a line opens to: set in from it, along a hairline. */
const QUIET_BODY = "mt-2 border-l border-border pl-4";

/** A path as its last two segments: the folder a CLAUDE.md is in, and its name. */
const fileOf = (path: string) => path.split("/").filter((part) => part !== "").slice(-2).join("/");

/**
 * A Claude Code run's first line (`claude-code-loaded`): what the run reported
 * it loaded, as one quiet line. It names each CLAUDE.md, the skill count, the
 * model and the effort (marked asked until the run reports it), and unfolds
 * to the skills by name and each CLAUDE.md's full path.
 */
function LoadedLine({ item }: { item: DataItem }) {
  const [open, setOpen] = useState(false);
  const loaded = readClaudeCodeLoaded(item.value);
  if (loaded === undefined) return null;
  const { model, instructions, skills, effort } = loaded;
  const parts = [
    instructions.length === 0 ? "no CLAUDE.md" : instructions.map(fileOf).join(", "),
    `${skills.length} ${skills.length === 1 ? "skill" : "skills"}`,
    ...(model === null ? [] : [model]),
    ...(effort === null ? [] : [`effort ${effort.level}${!effort.reported ? " (asked)" : ""}`]),
  ];
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section aria-label="What Claude Code loaded" data-line="claude-code-loaded" className="w-full">
        <FoldTrigger aria-label={open ? "Hide what Claude Code loaded" : "Show what Claude Code loaded"} className={cn(QUIET_LINE, "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring")}>
          <span className="shrink-0 font-medium text-text-2">Loaded</span>
          <span className="min-w-0 truncate">{parts.join(" · ")}</span>
        </FoldTrigger>
        <CollapsibleContent asChild>
          <dl data-part="body" className={cn(QUIET_BODY, "flex flex-col gap-2.5 text-sm")}>
            <div>
              <dt className="text-xs text-text-3">CLAUDE.md</dt>
              {instructions.length === 0 ? <dd className="text-xs">none</dd> : instructions.map((path) => <dd key={path} className="font-mono text-xs break-all">{path}</dd>)}
            </div>
            <div>
              <dt className="text-xs text-text-3">Skills</dt>
              <dd className="font-mono text-xs">{skills.length === 0 ? "none" : skills.join(", ")}</dd>
            </div>
          </dl>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * A text from outside that was flagged, or that nothing could check: what the check
 * said, where the text was read and who wrote it. The worker read it with the same
 * warning; the text itself stays where it was read.
 */
function OutsideTextLine({ item }: { item: DataItem }) {
  const notice = readOutsideTextNotice(item.value);
  if (notice === undefined) return null;
  const { flagged, title, why, source, author } = notice;
  return (
    <div role="note" data-line="outside-text" className={cn("w-full rounded-lg border px-3 py-1.5 text-sm text-text-2", flagged ? "border-warning-line bg-warning-soft" : "border-dashed border-border")}>
      <span className={cn("font-medium", flagged ? "text-warning-text" : "text-foreground")}>{title}</span>
      <span>{` · ${why}`}</span>
      <div className="text-xs break-all text-text-3">
        {source}
        {author === undefined ? null : ` by ${author}`}
      </div>
    </div>
  );
}

/** The finished-task card's chevron, alone at its header's end: padded so the control is more than its glyph. */
const CHEVRON = "shrink-0 rounded-sm p-1 text-text-3 hover:bg-surface-raised hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/**
 * A header that holds controls of its own as its fold's toggle: a click
 * anywhere on it opens or folds the card, except on a control inside it (the
 * title that opens the task, a pull request's link, the chevron, which
 * toggles by itself).
 */
function toggleOnHeader(setOpen: (update: (open: boolean) => boolean) => void) {
  return (event: MouseEvent<HTMLElement>) => {
    if ((event.target as Element).closest("a, button, input, [role=button]") !== null) return;
    setOpen((open) => !open);
  };
}

/**
 * The conversation's pull requests' states by link, from its tasks' run
 * session records as the board carries them (kept true by each run's follow), so a finished task's card
 * names a merge it didn't wait for. Empty outside {@link PullRequestStatesProvider}:
 * a card then names the state its task's landing was stamped with.
 */
const PullRequestStates = createContext<ReadonlyMap<string, string>>(new Map());

/** The states of `tasks`' pull requests, from the board's rows, for every finished-task card under it. */
export function PullRequestStatesProvider({ tasks, children }: { tasks: readonly CodingBoardTask[] | undefined; children: ReactNode }) {
  const states = useMemo(() => new Map(teammatePullRequests(tasks ?? NO_TASKS).flatMap((pr) => (pr.url === null ? [] : [[pr.url, pr.state] as const]))), [tasks]);
  return <PullRequestStates.Provider value={states}>{children}</PullRequestStates.Provider>;
}

/**
 * Where a finished coding task's work went, as its task card says it: its
 * pull request as `PR #N · state`, a link, its state the run's record's when
 * the conversation read it ({@link PullRequestStates}), else the landing's;
 * *merged into …* or *landed on …*; *no PR* when nothing landed. Nothing for
 * a plain worker's task, or before the board is read.
 */
function TaskLanded({ taskId }: { taskId: string | undefined }) {
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  const states = useContext(PullRequestStates);
  // The board's list (`TaskLine`'s read, so one watch serves both), folded or not.
  const task = useView(codingBoardViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined }).value?.find((t) => t.id === taskId);
  if (task === undefined || task.harness == null) return null;
  const landed = task.landed;
  if (landed == null) return <span className="shrink-0 text-xs text-text-3" data-task-landed="none">no PR</span>;
  if (landed.kind !== "pull-request") return <span className="shrink-0 text-xs text-text-2" data-task-landed={landed.kind}>{landedLabel(landed)}</span>;
  const url = landed.url === undefined ? null : safePullRequestUrl(landed.url);
  const label = landedLabel(landed, (url === null ? undefined : states.get(url)) ?? landed.state);
  return (
    <PullRequestLink url={url} className="shrink-0 text-sm font-medium text-text-2" linkClassName="text-brand underline-offset-2 hover:underline" data-task-landed="pull-request">
      {label}
    </PullRequestLink>
  );
}

/**
 * A filed task's ending (`workforce:result`), as the lab's card: one line
 * with the worker, how it ended, where a coding task's work went and when.
 * Its title opens the task's popup; the rest of the line unfolds the
 * worker's reply under it, and folds it again. The reply is read for that
 * task only once unfolded. The item's own text is the
 * board's ending message ("Task "…" (task_…) completed"), which is for the
 * model and repeats the title, so the line never draws it.
 */
function ResultReportLine({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, avatarOf, openTask } = useLineContext();
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  const value = item.value as Partial<TaskResultValue>;
  const from = value.from ?? "";
  const failed = value.ending === "errored";
  const cancelled = value.ending === "cancelled";
  const said = `${from === "" ? "The task" : nameOf(from)} ${failed ? "couldn't finish" : cancelled ? "was cancelled" : "finished"}: ${value.title ?? ""}`;
  const taskId = value.taskId;
  const opens = taskId !== undefined && openTask !== undefined ? () => openTask(taskId) : undefined;
  const [open, setOpen] = useState(false);
  const workerName = from === "" ? "the task" : nameOf(from);
  const whose = from === "" ? "the task's" : `${workerName}'s`;
  // The popup's read of this one task (`useTaskDetail`'s view and input), made only while unfolded.
  const read = useView(codingBoardViewRef(), { sessionId: sessionId ?? "", taskId: taskId ?? "" }, { client, pollIntervalMs, enabled: open && sessionId !== undefined && taskId !== undefined });
  const task = read.value?.find((t) => t.id === taskId);
  const reply = task?.detail?.answer ?? task?.error ?? undefined;
  // The answer's report when harness-manager read one (the board's `report` on the task named), else the reply as compact
  // Markdown. Only a coding task's answer is a run's report: a plain worker's task has no harness.
  const report = task?.detail?.answer == null || task.harness == null ? null : task.report;

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        aria-label={`Task result from ${workerName}`}
        data-line="result"
        data-task-id={taskId ?? ""}
        data-status={failed ? "failed" : cancelled ? "cancelled" : "done"}
        className="group/result relative w-full overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="flex cursor-pointer items-center gap-2 px-3.5 py-2 text-sm group-data-[state=open]/result:border-b group-data-[state=open]/result:border-border" data-part="label" onClick={toggleOnHeader(setOpen)}>
          {from === "" ? null : avatarOf?.(from) ?? null}
          {opens === undefined ? (
            <span className={cn("min-w-0 truncate font-medium", failed && "text-destructive")}>{said}</span>
          ) : (
            <button type="button" aria-label={said} onClick={opens} className={cn("min-w-0 truncate text-left font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring", failed && "text-destructive")}>
              {said}
            </button>
          )}
          <TaskLanded taskId={taskId} />
          <span className="flex-1" />
          <LineTime ts={item.ts} />
          <FoldTrigger aria-label={open ? `Hide ${whose} result` : `Show ${whose} result`} className={CHEVRON} />
        </div>
        {open ? (
          <div data-part="body" className="px-4 py-3">
            {reply !== undefined ? (
              <CompactReport report={report} checks={null} answer={reply} />
            ) : (
              <p className="text-sm text-text-3">{read.value === undefined ? (read.stale ? "This result couldn't be loaded." : "Loading…") : "No result was written."}</p>
            )}
          </div>
        ) : null}
      </section>
    </Collapsible>
  );
}

/**
 * Whether the lab's look draws `line`: a stretch of thinking with no tool call
 * draws nothing (the compact steps show calls only), nor does a wait that
 * isn't for you (a block's own `ctx.suspend`), nor an item {@link workstationRenderers} turns off (a status, a
 * source, a trace). What reads what is on screen reads this: the unread
 * count, the answering line, the empty conversation.
 */
export function drawsLine(line: ItemLine): boolean {
  if (line.kind === "steps") return line.items.some((item) => item.type === "tool_output");
  if (line.kind === "suspension") return suspendForUserKindOf(line.item) !== undefined;
  if (line.kind === "item") return (workstationRenderers as Record<string, unknown>)[line.item.type] !== false;
  return true;
}

/** No board tasks read yet: one array, so a memoized card doesn't redraw for a new empty one. */
const NO_TASKS: readonly CodingBoardTask[] = [];
/** No roster read yet. */
const NO_WORKERS: readonly RosterEntry[] = [];

/**
 * The card a filed task shows until the board's task arrives: a pending task with what the filing said.
 * It names no harness: the server fills a coding task's, and the board's row says which. One object per item, so the memoized card skips re-renders.
 */
const placeholders = new WeakMap<DataItem, CodingBoardTask>();
function placeholderOf(item: DataItem, value: Partial<FiledTaskValue>): CodingBoardTask {
  let task = placeholders.get(item);
  if (task === undefined) {
    const title = value.title ?? "";
    // Queued, with nothing open on it.
    task = { id: value.taskId ?? "", goal: title, title, assignee: value.assignee ?? "", status: "queued", attempts: 0, asks: [], harness: null, modelRefused: null, review: null, landed: null, error: null, pullRequests: [], runFlow: null, detail: null, report: null };
    placeholders.set(item, task);
  }
  return task;
}

/** Only the session's `data` items are read for a task's draft cards. */
const DATA_ITEMS = ["data"];

/**
 * A task the worker filed, as the lab's live card: from the filing until the
 * board's task arrives, then from that task, in the same place. The board's
 * tasks are the conversation's (the session its `FlowProvider` names), and
 * whether the task is a coding task is the roster's.
 *
 * A task for Plugin Manager runs in a session of its own, and the plugin
 * card its turn offers (a draft, or a turn-off or remove) lands there. The
 * conversation that filed it, the one the user is in, draws that card under
 * the task's: read from the task's run
 * session, its own items only (by the task, or by its run's request). No
 * other worker's run is read.
 */
function TaskLine({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, avatarOf, openTask } = useLineContext();
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  // `useTasks`' read, made here: the same view and input, so one watch serves both.
  const board = useView(codingBoardViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined });
  const tasks = board.value ?? NO_TASKS;
  const roster = useView(rosterView, {}, { client, pollIntervalMs }).value ?? NO_WORKERS;
  const value = item.value as Partial<FiledTaskValue>;
  const coderOf = (id: string) => roster.find((w) => w.id === id && takesTasks(w));
  const task = tasks.find((t) => t.id === value.taskId) ?? placeholderOf(item, value);
  const worker = workerOf(task);
  const offers = !useContext(InPopup);
  const run = worker === PLUGIN_MANAGER_WORKER ? (task.run ?? null) : null;
  const feed = useSessionFeed(run?.sessionId ?? null, { client, itemTypes: DATA_ITEMS });
  const cards = (feed?.items ?? []).filter(
    (kept): kept is DataItem =>
      kept.type === "data" && PLUGIN_CARDS.includes((kept as DataItem).dataType) && (kept.taskId === task.id || kept.requestId === run?.requestId),
  );
  // A stale feed, or a board read that failed, doesn't read a lease as lapsed, as the panel's sections don't.
  const stale = useStale(sessionId) || board.stale;
  const card = <TaskCard task={task} nameOf={nameOf} avatar={avatarOf?.(worker)} coding={coderOf(worker) !== undefined} stale={stale} onOpen={openTask ?? (() => undefined)} />;
  if (cards.length === 0) return card;
  return (
    <div className="flex w-full flex-col gap-2">
      {card}
      {cards.map((kept) =>
        kept.dataType === PLUGIN_CHANGE_DATA_TYPE ? <PluginChangeCard key={kept.id} item={kept} offers={offers} /> : <PluginDraftCard key={kept.id} item={kept} offers={offers} />,
      )}
    </div>
  );
}

/** The cards Plugin Manager's turn offers, drawn under the task that asked it as where it offered them. */
const PLUGIN_CARDS: readonly string[] = [PLUGIN_DRAFT_DATA_TYPE, PLUGIN_CHANGE_DATA_TYPE];

/** Plugin Manager's draft card where its turn offered it: offering nothing in a popup. */
function DraftLine({ item }: { item: DataItem }) {
  return <PluginDraftCard item={item} offers={!useContext(InPopup)} />;
}

/** Plugin Manager's change card where its turn offered it: offering nothing in a popup. */
function ChangeLine({ item }: { item: DataItem }) {
  return <PluginChangeCard item={item} offers={!useContext(InPopup)} />;
}

/**
 * The registry's approval line, over a stop read by its kind: one a store kept
 * under the reason's old name reaches it as the approval it is. The line is the
 * registry's, and compares the reason itself, so the lab hands it the
 * current one.
 */
function CurrentApprovalLine({ item, line }: { item: SuspensionItem; line?: ItemLine }) {
  const kind = suspendForUserKindOf(item);
  if (kind === "input" || kind === "review") return <QuestionLine item={item} {...(line === undefined ? {} : { line })} />;
  const approval = kind === "approval";
  const resolution = line?.kind === "suspension" ? line.resolution : undefined;
  if (approval && resolution !== undefined) return <AnsweredApprovalLine item={item} resolution={resolution} />;
  return <ApprovalLine item={approval && item.reason !== "user_approval" ? { ...item, reason: "user_approval" } : item} {...(line === undefined ? {} : { line })} />;
}

/**
 * A wait for your answer (`suspendForUser` for input or a review), drawn
 * where the screen answers (`canAnswer`, the conversation): the registry's
 * card that takes the answer, which then resumes the turn. A wait that
 * offers no way to send an answer says so, rather than leaving the turn
 * waiting with nothing to answer. A task's waits are its popup's, so a screen
 * that doesn't answer draws nothing here. An answered one is its receipt,
 * read from the conversation's lines, so it stays answered after a reload or
 * an answer from another tab.
 */
function QuestionLine({ item, line }: { item: SuspensionItem; line?: ItemLine }) {
  const { who, canAnswer } = useLineContext();
  if (canAnswer !== true) return null;
  const resolution = line?.kind === "suspension" ? line.resolution : undefined;
  const worker = who ?? "The agent";
  const answerable = item.allow?.includes("submit") === true;
  return (
    <section aria-label={`${worker} asks`} data-line="question">
      {answerable ? (
        <SuspensionCard item={item} {...(resolution === undefined ? {} : { isResolved: true, resolution })} />
      ) : (
        <p role="alert" className="rounded-lg border border-destructive/40 px-3 py-2 text-sm text-destructive">
          {worker} asked “{item.title ?? item.message}”, but the question came with no way to send an answer, so it can't be answered here. Stop the turn to move on.
        </p>
      )}
    </section>
  );
}

/**
 * The conversation's tool calls, for a line that names one: an answered
 * approval reads the call it held from here. The conversation provides its
 * lines' calls; without it a line finds none.
 */
const ToolCallsContext = createContext<readonly ToolOutputItem[]>([]);

/** Provides `lines`' tool calls to the lines drawn under it. */
export function ToolCallsOf({ lines, children }: { lines: readonly ItemLine[]; children: ReactNode }) {
  const calls = useMemo(
    () => lines.flatMap((line) => (line.kind === "steps" ? line.items.filter((item): item is ToolOutputItem => item.type === "tool_output") : [])),
    [lines],
  );
  return <ToolCallsContext.Provider value={calls}>{children}</ToolCallsContext.Provider>;
}

/**
 * The call a stop holds, named in its block instance id as the engine writes
 * it (`tool[<name>][<step>:<callId>]`, escaped): the last record of that
 * call, the one that ran once answered.
 */
function heldCall(item: SuspensionItem, calls: readonly ToolOutputItem[]): ToolOutputItem | undefined {
  const match = [...(item.blockInstanceId ?? "").matchAll(/tool\[[^\]]*\]\[([^\]]*)\]/g)].at(-1);
  if (match === undefined) return undefined;
  let held: string;
  try {
    held = decodeURIComponent(match[1]!);
  } catch {
    return undefined;
  }
  return [...calls].reverse().find((c) => held === c.toolCall.callId || held.endsWith(`:${c.toolCall.callId}`));
}

/** A call's arguments, or none when they don't parse. */
function argumentsOf(call: ToolOutputItem): Record<string, unknown> {
  try {
    const args = JSON.parse(call.toolCall.arguments || "{}") as unknown;
    return args !== null && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** `instructions` → "Instructions", `allowedTools` → "Allowed tools". */
const labelOf = (key: string) => {
  const words = key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * An argument's entries as labelled values, an object's own entries one level
 * in: `settings.tools` reads "Tools", or "Settings tools" when another entry
 * already reads "Tools". `path` is the entry's own, for a key.
 */
function detailsOf(args: Record<string, unknown>): { path: string; label: string; value: unknown }[] {
  type Entry = { path: string; outer?: string; inner: string; value: unknown };
  const entries: Entry[] = Object.entries(args).flatMap(([key, value]): Entry[] =>
    value !== null && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value as Record<string, unknown>).map(([inner, v]) => ({ path: `${key}.${inner}`, outer: key, inner, value: v }))
      : [{ path: key, inner: key, value }],
  );
  const taken = (inner: string) => entries.filter((e) => e.inner === inner).length > 1;
  return entries.map(({ path, outer, inner, value }) => ({ path, label: labelOf(outer !== undefined && taken(inner) ? `${outer} ${inner}` : inner), value }));
}

/** One value: text as Markdown, a list of words comma-joined, anything else as JSON. */
function DetailValue({ value }: { value: unknown }) {
  if (typeof value === "string") return <MarkdownText compact text={value} />;
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) return <span className="font-mono text-xs">{value.join(", ")}</span>;
  if (typeof value === "number" || typeof value === "boolean") return <span>{String(value)}</span>;
  return <pre className="overflow-x-auto font-mono text-xs whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</pre>;
}

const ANSWERED: Partial<Record<string, { said: string; verb: string; Icon: typeof CheckIcon; tone: string }>> = {
  approved: { said: "You approved", verb: "approved", Icon: CheckIcon, tone: "text-success" },
  rejected: { said: "You rejected", verb: "rejected", Icon: XIcon, tone: "text-destructive" },
};

/**
 * An approval you answered, as one quiet line: how you answered and what
 * was asked. It unfolds to what the answer let through: the call it held
 * (its tool, then each argument) when the conversation has it, else the
 * stop's own details.
 */
function AnsweredApprovalLine({ item, resolution }: { item: SuspensionItem; resolution: string }) {
  const { who } = useLineContext();
  const calls = useContext(ToolCallsContext);
  const [open, setOpen] = useState(false);
  const answer = ANSWERED[resolution] ?? { said: "Answered", verb: "answered", Icon: MinusIcon, tone: "text-text-3" };
  const call = heldCall(item, calls);
  const { approveOptions: _options, ...data } = (item.data ?? {}) as Record<string, unknown>;
  const details = call !== undefined ? detailsOf(argumentsOf(call)) : detailsOf(data);
  const opens = call !== undefined || details.length > 0;
  const label = (
    <>
      <answer.Icon aria-hidden className={cn("size-3.5 shrink-0", answer.tone)} />
      <span className="shrink-0 font-medium text-text-2">{answer.said}</span>
      {item.message ? <span className="min-w-0 truncate">{item.message}</span> : null}
    </>
  );
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        aria-label={`${who ?? "The agent"} asks`}
        data-line="approval"
        data-resolution={resolution}
        className="w-full"
      >
        {opens ? (
          <FoldTrigger aria-label={open ? `Hide what you ${answer.verb}` : `Show what you ${answer.verb}`} className={cn(QUIET_LINE, "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring")}>
            {label}
          </FoldTrigger>
        ) : (
          <div className={QUIET_LINE}>{label}</div>
        )}
        <CollapsibleContent asChild>
          <dl data-part="body" className={cn(QUIET_BODY, "flex flex-col gap-2.5 text-sm")}>
            {call === undefined ? null : (
              <div>
                <dt className="text-xs text-text-3">Tool</dt>
                <dd className="font-mono text-xs">{call.toolCall.name}</dd>
              </div>
            )}
            {details.map(({ path, label: name, value }) => (
              <div key={path}>
                <dt className="text-xs text-text-3">{name}</dt>
                <dd>
                  <DetailValue value={value} />
                </dd>
              </div>
            ))}
          </dl>
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * The lab's registry: the registry's failed, stopped and approval lines and
 * workforce's lines, the lab's bubbles for messages (a task's brief folded),
 * its own live card for a filed task, and the line a Claude Code run writes
 * naming what it loaded, and the line a flagged text from outside leaves. Module level, so the registry is one object. A
 * status, source or trace item draws nothing in the lab.
 */
export const workstationRenderers: RendererRegistry = {
  ...conversationLineRenderers,
  suspension: CurrentApprovalLine,
  message: withBrief(MessageLine),
  status: false,
  source: false,
  block_trace: false,
  data: {
    ...workforceLineRenderers,
    [FILED_TASK_DATA_TYPE]: TaskLine,
    [RECEIVED_MESSAGE_DATA_TYPE]: ReportLine,
    [TASK_RESULT_DATA_TYPE]: ResultReportLine,
    [PLUGIN_DRAFT_DATA_TYPE]: DraftLine,
    [PLUGIN_CHANGE_DATA_TYPE]: ChangeLine,
    [CLAUDE_CODE_LOADED]: LoadedLine,
    [OUTSIDE_TEXT]: OutsideTextLine,
  },
};

/** The registry a line is decided and drawn with: Workstation's own until {@link PluginCards} puts the plugins' under it. */
const LineRenderers = createContext<RendererRegistry>(workstationRenderers);

/**
 * The registry every reader of lines decides them with (`conversationLines`): Workstation's own over
 * its plugins' cards under {@link PluginCards}, Workstation's own alone outside it.
 */
export const useLineRenderers = (): RendererRegistry => useContext(LineRenderers);

/** Hands the registry `UiRenderers` built down to {@link useLineRenderers}. */
function PublishRenderers({ children }: { children?: ReactNode }) {
  const { renderers = workstationRenderers } = useFlowContext();
  return <LineRenderers.Provider value={renderers}>{children}</LineRenderers.Provider>;
}

/**
 * Plugins' cards in the conversation: the app kit's renderers slot (`item-renderers.renderers`,
 * keyed `data:<dataType>`) under {@link workstationRenderers}, so a plugin adds a card for its own
 * data type and never replaces a Workstation line. Everything under it draws and decides lines
 * with that one registry.
 */
export function PluginCards({ children }: { children?: ReactNode }) {
  return (
    <UiRenderers renderers={workstationRenderers}>
      <PublishRenderers>{children}</PublishRenderers>
    </UiRenderers>
  );
}

/**
 * One line, drawn through the registry the nearest `FlowProvider` holds
 * (the lab's, {@link workstationRenderers}), its steps compact. Memoized: a
 * streamed chunk redraws only the line that changed.
 */
export const Line = memo(function Line({ line }: { line: ItemLine }): ReactNode {
  return <ItemsRenderer lines={[line]} toolGroupRenderer={CompactSteps} />;
});

/** {@link linesNames}, kept one object while its inputs don't change. */
export function useLinesNames(nameOf: (id: string) => string, lookOf: (id: string) => Look, isCoding: (id: string) => boolean) {
  return useMemo(() => linesNames(nameOf, lookOf, isCoding), [nameOf, lookOf, isCoding]);
}


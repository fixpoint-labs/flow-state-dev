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
import { BanIcon, CheckIcon, CopyIcon, MinusIcon, XIcon } from "lucide-react";
import { createContext, memo, useContext, useMemo, useState, type ReactNode } from "react";
import type { DataItem, FileContent, MessageItem, SuspensionItem, ToolOutputItem } from "@flow-state-dev/core/items";
import { suspendForUserKindOf } from "@flow-state-dev/core/types";
import { CLAUDE_CODE_LOADED, readClaudeCodeLoaded } from "@flow-state-dev/claude-code/browser";
import { codingBoardViewRef, type CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { ItemsRenderer, useFlowContext, useSessionFeed, useView, type ItemLine, type RendererRegistry } from "@flow-state-dev/react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  SENT_MESSAGE_DATA_TYPE,
  TASK_RESULT_DATA_TYPE,
  rosterView,
  type FiledTaskValue,
  type ReceivedMessageValue,
  type RosterEntry,
  type SentMessageValue,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
// The provider and not the app's index: the read model draws its lines with this registry.
import { UiRenderers } from "@flow-state-dev/app/react";
import { useAppClient } from "../app/provider";
import { InPopup, useEntrySize } from "../lib/conversation-look";
import type { Look } from "../lib/looks";
import { PLUGIN_CHANGE_DATA_TYPE, PLUGIN_MANAGER_WORKER, PLUGIN_DRAFT_DATA_TYPE } from "../lib/plugin-draft";
import { movedLine } from "../lib/model-moves";
import { OUTSIDE_TEXT, readOutsideTextNotice } from "../lib/outside-text";
import { takesTasks } from "../lib/roster";
import { WAITING_CARD_DATA_TYPE } from "../lib/waiting-card";
import { workerOf } from "../lib/task";
import { useStale } from "../lib/use-watch";
import { Avatar } from "./Avatar";
import { SuspensionCard } from "@flow-state-dev/ui/components/suspension-card.tsx";
import { ApprovalLine, conversationLineRenderers, useLineContext, type LineContextValue } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { MessageFiles } from "@flow-state-dev/ui/components/message.tsx";
import { MarkdownText } from "@flow-state-dev/ui/components/message-response.tsx";
import { FoldTrigger, SentLine, sentWords, withBrief, workforceLineRenderers } from "@flow-state-dev/ui/components/workforce-lines.tsx";
import { useFillLinks } from "./fill-links";
import { clockTime, LineTime, SaidAt, SaidTime } from "./LineTime";
import { PluginChangeCard } from "./PluginChangeCard";
import { PluginDraftCard } from "./PluginDraftCard";
import { RailTips } from "./RailTip";
import { ReplyButtons, ToolbarButton } from "./ReplyButtons";
import { Steps } from "./step-words";
import { TaskCard } from "./TaskCard";
import { TaskLanded, TaskReply } from "./TaskResult";
import { CHEVRON, toggleOnHeader, WorkEntry, type EntryState } from "./WorkEntry";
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

/** What you said, and what the worker said. */
function MessageLine({ item, line }: { item: MessageItem; line?: ItemLine }) {
  const { readFile } = useLineContext();
  const { openPage } = useFillLinks();
  const compact = useContext(InPopup);
  // In a plugin's chat the time stands beside your words, in view where the chat says so.
  const beside = useContext(SaidAt) !== undefined;
  if (line?.kind === "user") {
    const files = filesOf(item);
    const text = textOf(item);
    const at = clockTime(item.ts);
    return (
      <div className={cn("group/mine relative flex", beside ? "items-baseline-last justify-end gap-2" : "flex-col items-end gap-1.5")}>
        {beside ? <SaidTime /> : null}
        <div className={beside ? "flex max-w-[min(560px,85%)] min-w-0 flex-col items-end gap-1.5" : "contents"}>
        {files.length > 0 ? <MessageFiles files={files} readFile={readFile} onOpenSource={({ page, item: of }) => openPage(page, of)} /> : null}
        {/* A line of files alone has no words to box. */}
        {text !== "" || files.length === 0 ? (
          <div className={cn("rounded-xl bg-(--mine) px-4 py-2.5 text-base leading-[1.5] wrap-anywhere whitespace-pre-wrap text-(--on-mine)", beside ? "max-w-full" : "max-w-[min(560px,85%)]")} data-entry="user">
            {text}
          </div>
        ) : null}
        </div>
        {beside || at === undefined ? null : (
          <time dateTime={new Date(item.ts).toISOString()} className={"absolute top-full right-1 pt-1 font-mono text-xs text-text-3 opacity-0 transition-opacity group-hover/mine:opacity-100 pointer-coarse:static pointer-coarse:pt-0 pointer-coarse:opacity-100"} data-part="time">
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
      {/* Under the words, since that is when they ended. One out of view takes no room. */}
      {incomplete || item.status === "in_progress" ? null : <SaidTime className="pointer-events-none absolute top-full left-0 group-data-timed/line:static group-data-timed/line:mt-1 group-data-timed/line:block" />}
      {/* A popup's run has its own Copy for the result; a conversation's reply gets one each. */}
      {compact || text.trim() === "" ? null : (
        // Runs the reply's height, so the toolbar stays on screen while a reply taller than the screen is read.
        <div className="pointer-events-none absolute -top-9 right-0 bottom-0 z-10 pointer-coarse:static">
          <div data-part="reply-buttons" className="sticky top-2 flex w-fit items-center gap-1 rounded-lg border border-border bg-card p-1 opacity-0 shadow-(--shadow-card) transition-opacity group-hover/reply:pointer-events-auto group-hover/reply:opacity-100 has-focus-visible:pointer-events-auto has-focus-visible:opacity-100 pointer-coarse:pointer-events-auto pointer-coarse:static pointer-coarse:mt-1 pointer-coarse:flex-wrap pointer-coarse:border-0 pointer-coarse:bg-transparent pointer-coarse:p-0 pointer-coarse:opacity-100 pointer-coarse:shadow-none">
            <RailTips>
              <CopyReply text={text} />
              {/* A half-written reply gets none, one whose run died and will run again included; one cut off for good is all there is of it. */}
              {incomplete || item.status !== "in_progress" ? <ReplyButtons replyId={item.id} text={text} /> : null}
            </RailTips>
          </div>
        </div>
      )}
    </div>
  );
}

/** A reply's Copy: its Markdown to the clipboard. */
function CopyReply({ text }: { text: string }) {
  const { copied, copy } = useCopy();
  const Icon = copied ? CheckIcon : CopyIcon;
  return (
    <ToolbarButton
      onClick={() => void copy(text)}
      aria-label={copied ? "Copied" : "Copy reply"}
      data-part="copy-reply"
      icon={<Icon aria-hidden className="size-4" />}
      words={copied ? "Copied" : "Copy"}
    />
  );
}

/** What a message's line shows of it: its first line with words, without the Markdown it starts with. */
const firstLineOf = (text: string) => text.split("\n").map((line) => line.replace(/^[\s#>*-]+/, "").trim()).find((line) => line !== "") ?? "";

/** A message's whole words, under its line. */
const Words = ({ text }: { text: string }) => <MarkdownText compact text={text} />;

/** The messages each entry tells after its own, by its item's id (`toldOnce`). None in a popup, which draws every message. */
export const LaterMessages = createContext<ReadonlyMap<string, readonly DataItem[]>>(new Map());

/** What `item`'s entry tells after it: all of it, and what stands right under it, up to the first that has a line of its own. */
function useLater(item: DataItem): { later: readonly DataItem[]; under: readonly DataItem[] } {
  const told = useContext(LaterMessages);
  const later = told.get(item.id) ?? [];
  const apart = later.findIndex(({ id }) => told.has(id));
  return { later, under: apart === -1 ? later : later.slice(0, apart) };
}

/** `item`, sent to the teammate on the task it names once the board says who that is: a task's id says nothing to a reader. */
function useSentTo(item: DataItem): DataItem {
  const { sessionId } = useFlowContext();
  const { client, pollIntervalMs } = useAppClient();
  const { to } = item.value as Partial<SentMessageValue>;
  const taskId = typeof to === "object" && "task" in to ? to.task : undefined;
  // The read `TaskLine` makes, so one watch serves both.
  const board = useView(codingBoardViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: sessionId !== undefined && taskId !== undefined });
  const task = taskId === undefined ? undefined : board.value?.find((row) => row.id === taskId);
  return task === undefined || workerOf(task) === "" ? item : { ...item, value: { ...(item.value as object), to: workerOf(task) } };
}

const isReceived = (item: DataItem) => item.dataType === RECEIVED_MESSAGE_DATA_TYPE;
const wordsOf = (item: DataItem) => (isReceived(item) ? workerReplyTextOf((item.value as Partial<ReceivedMessageValue>).text) : ((item.value as Partial<SentMessageValue>).text ?? ""));

/** What an entry opens to: each message whole, under who wrote it and when, with the answer it waited for or why there is none. */
function Exchange({ messages }: { messages: readonly DataItem[] }) {
  const { nameOf = (id: string) => id, who } = useLineContext();
  return messages.map((item) => {
    const received = isReceived(item);
    const { answer, reason } = received ? { answer: null, reason: undefined } : sentWords(item.value as Partial<SentMessageValue>, nameOf);
    return (
      <div key={item.id} data-part="message" className="flex w-full flex-col gap-0.5">
        <p className="flex items-baseline gap-2 text-xs font-medium text-text-2">
          {received ? nameOf((item.value as Partial<ReceivedMessageValue>).from ?? "") : who}
          <LineTime ts={item.ts} />
        </p>
        <Words text={wordsOf(item)} />
        {answer === null ? null : (
          <div data-part="answer" className="mt-1 border-l border-border pl-3">
            <Words text={answer} />
          </div>
        )}
        {reason === undefined ? null : (
          <p data-part="reason" className="text-xs text-text-3">
            {reason}
          </p>
        )}
      </div>
    );
  });
}

const WE_TOLD: EntryState = { word: "told", tone: "text-text-3" };
const THEY_WROTE: EntryState = { word: "wrote", tone: "text-text-3" };
const THEY_REPLIED: EntryState = { word: "replied", tone: "text-text-3" };
const WE_ANSWERED: EntryState = { word: "answered", tone: "text-text-3" };

/** How an exchange stands by its last message, or `alone` while it is only the first; and its length, once it is more than an answer. */
function exchangeState(later: readonly DataItem[], alone: EntryState): { state: EntryState; time?: string } {
  const last = later.at(-1);
  if (last === undefined) return { state: alone };
  const sent = last.value as Partial<SentMessageValue>;
  // One that waits for its own answer stands as it does alone.
  const state = isReceived(last) ? THEY_REPLIED : sent.wait === undefined ? WE_ANSWERED : sentState(sent, sentWords(sent, String).state, false);
  return { state, ...(later.length > 1 ? { time: `${later.length + 1} messages` } : {}) };
}

/** How a message this teammate sent stands, `replied` when its popup's read found an answer. */
function sentState(value: Partial<SentMessageValue>, state: ReturnType<typeof sentWords>["state"], replied: boolean): EntryState {
  if (state === "paused") return { word: "paused", tone: "text-text-3" };
  if (state === "refused") return { word: "not sent", tone: "text-destructive" };
  if (state === "failed") return { word: "not answered", tone: "text-destructive" };
  if (state === "waiting") return { word: "asking", tone: "text-brand" };
  if (replied || value.wait?.status === "answered") return THEY_REPLIED;
  return value.wait === undefined ? WE_TOLD : { word: "no answer yet", tone: "text-text-3" };
}

/**
 * A message this teammate sent (`workforce:sent`), at the size this viewer
 * chose: a line under who it went to, that opens to its words, the answer or
 * why there is none. At full size, and in a popup, it is the registry's line,
 * with a quiet one under it for the exchange that followed. An answer that
 * stands apart from the message it answers is a quiet line at every size.
 */
export function MessageSentLine({ item: written }: { item: DataItem }) {
  const item = useSentTo(written);
  const { nameOf = (id: string) => id, avatarOf, openMessage, sentStatusOf } = useLineContext();
  const size = useEntrySize("message");
  const inPopup = useContext(InPopup);
  const { later, under } = useLater(item);
  const value = item.value as Partial<SentMessageValue>;
  const { messageId } = value;
  const { state, said, to, worker, text } = sentWords(value, nameOf);
  if (!inPopup && state === "sent" && worker !== undefined && value.wait === undefined && value.inReplyTo !== undefined) return <QuietMessage item={item} later={later} />;
  if (size === "large") {
    return under.length === 0 ? <SentLine item={item} /> : (
      <div className="flex w-full flex-col gap-1.5">
        <SentLine item={item} />
        <QuietMessage item={under[0]!} later={under.slice(1)} />
      </div>
    );
  }
  const paused = state === "paused";
  // Only a message that went to a worker, and has its id, has an exchange to open.
  const opens = state === "refused" || paused || worker === undefined || messageId === undefined || openMessage === undefined ? undefined : () => openMessage({ to: worker, messageId, text });
  return (
    <WorkEntry
      data-line="sent"
      data-to={worker ?? to}
      data-state={state}
      {...(messageId === undefined ? {} : { "data-message-id": messageId })}
      size={size}
      face={worker === undefined || paused ? null : avatarOf?.(worker)}
      who={paused ? undefined : to}
      title={paused ? said : firstLineOf(text)}
      said
      {...exchangeState(later, sentState(value, state, messageId !== undefined && sentStatusOf?.(messageId) === "replied"))}
      label={paused ? said : `${said}: ${text}`}
      onOpen={opens}
    >
      <Exchange messages={[item, ...later]} />
    </WorkEntry>
  );
}

/**
 * A message another teammate sent this one (`workforce:received`), at the
 * size this viewer chose: a line under who sent it, that opens to its words
 * and the answer. A reply to one this teammate sent is a quiet line
 * (`QuietMessage`) at every size. At full size, and in a popup, any other is
 * the lab's report card (`ReportCard`): a header strip with the sender and
 * its time, that folds the body away; then the message, and a quiet line for
 * the answer. The registry's received line is the dashed one-box look; the
 * lab draws its own.
 */
function ReportLine({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, avatarOf } = useLineContext();
  const size = useEntrySize("message");
  const { later, under } = useLater(item);
  const value = item.value as Partial<ReceivedMessageValue>;
  if (value.inReplyTo !== undefined) return <QuietMessage item={item} later={later} />;
  if (size === "large") {
    return under.length === 0 ? <ReportCard item={item} /> : (
      <div className="flex w-full flex-col gap-1.5">
        <ReportCard item={item} />
        <QuietMessage item={under[0]!} later={under.slice(1)} />
      </div>
    );
  }
  const from = value.from ?? "";
  const label = `From ${nameOf(from)}`;
  return (
    <WorkEntry
      aria-label={label}
      data-line="received"
      data-from={from}
      data-message-id={value.id ?? ""}
      size={size}
      face={avatarOf?.(from)}
      who={nameOf(from)}
      title={firstLineOf(wordsOf(item))}
      said
      {...exchangeState(later, THEY_WROTE)}
      label={label}
    >
      <Exchange messages={[item, ...later]} />
    </WorkEntry>
  );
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
 * An answer to an earlier message, by either teammate, as one quiet line: who
 * answered whom and when, and how many more messages followed it. The teammate
 * whose conversation this is sums an answer up in its own words, so the line
 * carries none of it; the whole line unfolds it, as Markdown.
 */
function QuietMessage({ item: written, later }: { item: DataItem; later: readonly DataItem[] }) {
  const item = useSentTo(written);
  const { nameOf = (id: string) => id, avatarOf } = useLineContext();
  const received = isReceived(item);
  const { from = "", id } = item.value as Partial<ReceivedMessageValue>;
  const sent = sentWords(item.value as Partial<SentMessageValue>, nameOf);
  const other = received ? from : sent.worker;
  const name = received ? nameOf(from) : sent.to;
  const [open, setOpen] = useState(false);
  const opens = later.length > 0 || wordsOf(item).trim() !== "";
  const whose = received ? `${name}'s reply` : `the answer to ${name}`;
  const label = (
    <>
      {other === undefined ? null : (avatarOf?.(other) ?? null)}
      <span className="min-w-0 truncate">
        {received ? null : "Answered "}
        <span className="font-medium text-text-2">{name}</span>
        {received ? " replied" : null}
        {later.length === 0 ? null : ` · ${later.length + 1} messages`}
      </span>
      <LineTime ts={item.ts} />
    </>
  );

  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section
        aria-label={received ? `Reply from ${name}` : `Answer to ${name}`}
        data-line={received ? "received" : "sent"}
        {...(received ? { "data-from": other } : { "data-to": other })}
        data-message-id={(received ? id : (item.value as Partial<SentMessageValue>).messageId) ?? ""}
        data-reply="true"
        className="w-full"
      >
        {opens ? (
          <FoldTrigger aria-label={`${open ? "Hide" : "Show"} ${whose}`} className={cn(QUIET_LINE, "hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring")}>
            {label}
          </FoldTrigger>
        ) : (
          <div className={QUIET_LINE}>{label}</div>
        )}
        <CollapsibleContent data-part="body" className={cn(QUIET_BODY, "flex flex-col gap-2")}>
          {later.length === 0 ? <Words text={wordsOf(item)} /> : <Exchange messages={[item, ...later]} />}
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

/** How a finished task's line reads for each ending. */
const ENDINGS = {
  done: { verb: "finished", Icon: CheckIcon, tone: "text-success-text" },
  failed: { verb: "couldn't finish", Icon: XIcon, tone: "text-destructive" },
  cancelled: { verb: "was cancelled", Icon: BanIcon, tone: "text-text-3" },
} as const;

/**
 * A filed task's ending (`workforce:result`), as one quiet line over the
 * answer about it: how it ended, where a coding task's work went, and when.
 * The conversation draws it only where the task's own entry, which says how it
 * ended too, is further up (`foldedResults`). Its words open the task's popup;
 * the rest of the line unfolds the result under it. The item's own text is the
 * board's ending message ("Task "…" (task_…) completed"), which is for the
 * model and repeats the title, so the line never draws it.
 */
function ResultLine({ item }: { item: DataItem }) {
  const { nameOf = (id: string) => id, openTask } = useLineContext();
  const value = item.value as Partial<TaskResultValue>;
  const from = value.from ?? "";
  const status = value.ending === "errored" ? "failed" : value.ending === "cancelled" ? "cancelled" : "done";
  const { verb, Icon, tone } = ENDINGS[status];
  const said = `${from === "" ? "The task" : nameOf(from)} ${verb}: ${value.title ?? ""}`;
  const taskId = value.taskId;
  const opens = taskId !== undefined && openTask !== undefined ? () => openTask(taskId) : undefined;
  const [open, setOpen] = useState(false);
  const whose = from === "" ? "the task's" : `${nameOf(from)}'s`;
  return (
    <Collapsible open={open} onOpenChange={setOpen} asChild>
      <section aria-label={`Task result from ${from === "" ? "the task" : nameOf(from)}`} data-line="result" data-task-id={taskId ?? ""} data-status={status} className="w-full">
        <div className={cn(QUIET_LINE, "cursor-pointer")} data-part="label" onClick={toggleOnHeader(setOpen)}>
          <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />
          {opens === undefined ? (
            <span className="min-w-0 truncate">{said}</span>
          ) : (
            <button type="button" aria-label={said} title={value.title} onClick={opens} className="min-w-0 truncate rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring">
              {said}
            </button>
          )}
          <TaskLanded taskId={taskId} />
          {/* A narrow window's width goes to what finished. */}
          <span className="contents max-sm:hidden">
            <LineTime ts={item.ts} />
          </span>
          <FoldTrigger aria-label={open ? `Hide ${whose} result` : `Show ${whose} result`} className={CHEVRON} />
        </div>
        <CollapsibleContent data-part="body" className={QUIET_BODY}>
          <TaskReply taskId={taskId} />
        </CollapsibleContent>
      </section>
    </Collapsible>
  );
}

/**
 * Whether the lab's look draws `line`: a stretch of thinking with no tool call
 * draws nothing (the compact steps show calls only), nor does a wait that
 * isn't for you (a block's own `ctx.suspend`), nor where a worker showed a waiting task's card (the conversation
 * draws the card there itself), nor an item {@link workstationRenderers} turns off (a status, a source, a trace).
 * What reads what is on screen reads this: the answering line, the empty conversation.
 */
export function drawsLine(line: ItemLine): boolean {
  if (line.kind === "steps") return line.items.some((item) => item.type === "tool_output");
  if (line.kind === "suspension") return suspendForUserKindOf(line.item) !== undefined;
  if (line.kind === "data") return line.item.dataType !== WAITING_CARD_DATA_TYPE;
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
 * was asked, by its first line. It unfolds to what the answer let through: the call it held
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
  const asked = item.message?.split("\n").find((line) => line.trim() !== "");
  // An MCP tool's own name is for machines: the approval's title says the service and the tool in words.
  const tool = call?.toolCall.name.startsWith("mcp__") === true ? item.title : undefined;
  const label = (
    <>
      <answer.Icon aria-hidden className={cn("size-3.5 shrink-0", answer.tone)} />
      <span className="shrink-0 font-medium text-text-2">{answer.said}</span>
      {asked === undefined ? null : <MarkdownText inline text={asked} className="size-auto min-w-0" />}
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
                {tool === undefined ? <dd className="font-mono text-xs">{call.toolCall.name}</dd> : <dd>{tool}</dd>}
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
    [SENT_MESSAGE_DATA_TYPE]: MessageSentLine,
    [RECEIVED_MESSAGE_DATA_TYPE]: ReportLine,
    [TASK_RESULT_DATA_TYPE]: ResultLine,
    [PLUGIN_DRAFT_DATA_TYPE]: DraftLine,
    [PLUGIN_CHANGE_DATA_TYPE]: ChangeLine,
    [CLAUDE_CODE_LOADED]: LoadedLine,
    [OUTSIDE_TEXT]: OutsideTextLine,
    // Kept as a line for its place alone: the conversation draws the task's card there (`waitingCards`).
    [WAITING_CARD_DATA_TYPE]: () => null,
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
  return <ItemsRenderer lines={[line]} toolGroupRenderer={Steps} />;
});

/** {@link linesNames}, kept one object while its inputs don't change. */
export function useLinesNames(nameOf: (id: string) => string, lookOf: (id: string) => Look, isCoding: (id: string) => boolean) {
  return useMemo(() => linesNames(nameOf, lookOf, isCoding), [nameOf, lookOf, isCoding]);
}


"use client";

/**
 * Workforce's conversation lines, styled: a message another worker sent, a
 * message this worker sent, a task the conversation filed, a filed task's
 * ending, and a task's brief folded to one line.
 *
 * Spread {@link workforceLineRenderers} into a registry's `data` slot and
 * wrap the registry's message renderer in {@link withBrief}:
 *
 *     const renderers = {
 *       ...chatAssistantRenderers,
 *       message: withBrief(Message),
 *       data: { ...chatAssistantRenderers.data, ...workforceLineRenderers },
 *     };
 *
 * - received (`workforce:received`): under its sender's name and picture,
 *   marked when it answers a message, asks for a reply, or is the
 *   framework's "no answer".
 * - sent (`workforce:sent`): *Messaged ada*, one that asks for a reply too
 *   (the reply comes later as a message); *Asking ada…* while a waited send
 *   waits, then *Asked ada* and the answer; *Not sent to ada* and why when
 *   it was refused; *Not answered by ada* and why when a waited send's
 *   delivery failed; *Paused: agents were going in circles…*, muted and
 *   with no why, when the loop check or the message limit paused the
 *   chain. Each is one row, its words cut to the line; the answer,
 *   the why, and the whole words when there is no exchange to open, unfold
 *   under it. It opens the exchange (`openMessage`) and shows how it stands
 *   (`sentStatusOf`) where the screen says.
 * - task (`workforce:task`): *Filed a task for ada: …*, opening the task.
 * - result (`workforce:result`): *ada finished: …*, *couldn't finish*, *was
 *   cancelled*, opening the task.
 * - brief: the words workforce hands a worker when it starts a task are
 *   what the session was given, not words the user typed, so they fold to
 *   one *Task brief* line that opens to the message as the app draws it.
 * - steer: a message the task's filer or the board sent into a running task
 *   is not the worker's own words, so it folds to one line under who sent it,
 *   *From the task's filer*, with its first line beside it, opening to the
 *   message as the app draws it.
 * - {@link FoldTrigger}: those folds' trigger, a chevron that turns with its
 *   collapsible, for any app's own folding card to share.
 *
 * Names, pictures and what a click opens come from the screen's line context
 * (`conversation-lines`): `nameOf`, `avatarOf`, `openMessage`, `openTask`,
 * `sentStatusOf`. Outside a provider a line shows ids and opens nothing.
 */

import type { ComponentProps, ComponentType, ReactNode } from "react";
import type { DataItem, MessageItem } from "@flow-state-dev/core/items";
import type { ItemLine } from "@flow-state-dev/react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  SENT_MESSAGE_DATA_TYPE,
  sentTargetLabel,
  steerLineOf,
  TASK_RESULT_DATA_TYPE,
  taskBriefOf,
  type FiledTaskValue,
  type ReceivedMessageValue,
  type SentMessageValue,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
import { ChevronRightIcon, MessageSquareIcon } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { useLineContext } from "./conversation-lines";
import { MarkdownText } from "./message-response";

/** The look of a line about another worker: one row, a border, the card's ground. */
const ROW = "flex w-full max-w-[85%] items-center gap-2 rounded-md border px-3 py-1.5 text-left text-sm";
/** A row that opens something. */
const OPENS = "hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring";

/** A worker's name and picture, from the screen's context; the id and no picture outside one. */
function useWorker() {
  const { nameOf, avatarOf } = useLineContext();
  return { name: (id: string) => nameOf?.(id) ?? id, avatar: (id: string): ReactNode => avatarOf?.(id) ?? null };
}

/** A row that is a button when it opens something, else a plain block. */
function Row({ label, onOpen, className, children, ...data }: { label: string; onOpen?: () => void; className: string; children: ReactNode } & Record<`data-${string}`, string>) {
  return onOpen === undefined ? (
    <div aria-label={label} className={className} {...data}>
      {children}
    </div>
  ) : (
    <button type="button" aria-label={label} onClick={onOpen} className={cn(className, OPENS)} {...data}>
      {children}
    </button>
  );
}

/** A message another worker sent this one (`workforce:received`), under its sender's name. */
export function ReceivedLine({ item }: { item: DataItem }) {
  const { name, avatar } = useWorker();
  const value = item.value as Partial<ReceivedMessageValue>;
  const from = value.from ?? "";
  const notes = value.inReplyTo !== undefined ? ["reply"] : [];
  return (
    <section
      aria-label={`From ${name(from)}`}
      data-line="received"
      data-from={from}
      data-message-id={value.id ?? ""}
      className="max-w-[85%] rounded-md border border-dashed border-info/60 bg-info/5 px-3 py-2"
    >
      <div className="flex items-center gap-1.5 font-mono text-xs tracking-widest text-info uppercase" data-part="label">
        {avatar(from)}← {name(from)}
        {notes.map((note) => ` · ${note}`).join("")}
      </div>
      <MarkdownText className="mt-0.5 text-base" text={value.text ?? ""} />
    </section>
  );
}

/** What a waited send's answer says under its line, or nothing while it waits. */
function waitAnswer(wait: SentMessageValue["wait"]): string | null {
  if (wait?.status === "answered") return wait.reply ?? "";
  if (wait?.status === "running") {
    return wait.recipient === "waiting_on_person"
      ? "No answer by the deadline: it waits on the user. The answer comes as a message."
      : "No answer by the deadline yet. The answer comes as a message.";
  }
  return null;
}

/** What a paused send's line says, by why the chain paused. */
const PAUSED_WORDS = {
  no_progress: "Paused: agents were going in circles, so reply to continue",
  limit: "Paused: agents reached their message limit, so reply to continue",
} as const;

/** What a sent message's line says, read from its value. */
export interface SentWords {
  /** Whether it went, and how its wait or its chain stands. */
  state: "sent" | "waiting" | "failed" | "refused" | "paused";
  /** That state in words, naming who it went to: *Messaged ada*. */
  said: string;
  /** Who it went to: a worker by its name, a task or a conversation in workforce's words. */
  to: string;
  /** The worker's id, when it went to one. */
  worker: string | undefined;
  text: string;
  /** A waited send's answer, or why there is none yet. */
  answer: string | null;
  /** Why it was refused or failed. */
  reason: string | undefined;
}

/** Read a sent message's value into its line's words, for {@link SentLine} and an app that draws a line of its own. */
export function sentWords(value: Partial<SentMessageValue>, name: (id: string) => string): SentWords {
  // A worker by its name; a task or a conversation in workforce's words.
  const worker = typeof value.to === "string" ? value.to : undefined;
  const to = worker === undefined ? sentTargetLabel(value.to) : name(worker);
  // A waited send's line is written before the message has an id, and again if the wait fails: its wait says how it stands.
  // A paused one is the workforce stopping a loop (`paused`), not an error: a quiet notice, never the why the model reads.
  const state =
    value.paused !== undefined ? "paused" : value.refused !== undefined ? "refused" : value.wait?.status === "waiting" ? "waiting" : value.wait?.status === "failed" ? "failed" : value.messageId === undefined ? "refused" : "sent";
  const said =
    state === "paused" ? PAUSED_WORDS[value.paused === "limit" ? "limit" : "no_progress"] : state === "refused" ? `Not sent to ${to}` : state === "waiting" ? `Asking ${to}…` : state === "failed" ? `Not answered by ${to}` : value.wait !== undefined ? `Asked ${to}` : `Messaged ${to}`;
  const answer = state === "sent" ? waitAnswer(value.wait) : null;
  const reason = state === "refused" ? value.refused : state === "failed" ? value.wait?.error : undefined;
  return { state, said, to, worker, text: value.text ?? "", answer, reason };
}

/** A message this worker sent (`workforce:sent`), refused, failed and paused ones too. */
export function SentLine({ item }: { item: DataItem }) {
  const { openMessage, sentStatusOf } = useLineContext();
  const { name, avatar } = useWorker();
  const value = item.value as Partial<SentMessageValue>;
  const messageId = value.messageId;
  const { state, said, to, worker, text, answer, reason } = sentWords(value, name);
  const status = messageId === undefined ? undefined : sentStatusOf?.(messageId);
  // Only a message that went to a worker, and has its id, has an exchange to open.
  const opens = state !== "refused" && state !== "paused" && worker !== undefined && messageId !== undefined && openMessage !== undefined ? () => openMessage({ to: worker, messageId, text }) : undefined;
  // One row whatever its state, its words cut to the line. What the row can't hold unfolds under it:
  // the whole words when there is no exchange to show them, and the answer or why.
  const folds = opens === undefined || answer !== null || reason !== undefined;
  const label = state === "paused" ? said : `${said}: ${text}`;
  const row = state === "paused" ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{said}</span> : (
    <>
      {worker === undefined ? null : avatar(worker)}
      <span className={cn("shrink-0", state === "refused" || state === "failed" ? "text-destructive" : undefined)}>{said}:</span>{" "}
      <span className="min-w-0 flex-1 truncate text-muted-foreground" data-part="text">
        {text}
      </span>
      {status === undefined ? null : (
        <span className="shrink-0 text-xs text-muted-foreground" data-sent-status>
          {status}
        </span>
      )}
    </>
  );
  return (
    <div data-line="sent" data-to={worker ?? to} data-state={state} {...(messageId === undefined ? {} : { "data-message-id": messageId })} className="w-full max-w-[85%]">
      <Collapsible>
        {opens === undefined ? (
          <FoldTrigger aria-label={label} className={cn(ROW, "max-w-none border-border bg-card/60", OPENS)}>
            {row}
          </FoldTrigger>
        ) : (
          <div className={cn(ROW, "max-w-none border-border bg-card/60 pr-2")}>
            <button type="button" aria-label={label} onClick={opens} className="flex min-w-0 flex-1 items-center gap-2 text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
              {row}
            </button>
            {folds ? <FoldTrigger aria-label={`Show more: ${said}`} className="shrink-0 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground" /> : null}
          </div>
        )}
        {folds ? (
          <CollapsibleContent className="mt-1.5 ml-1 space-y-1 border-l pl-3 text-sm outline-none" data-part="body">
            {opens === undefined ? (
              <p className="whitespace-pre-wrap break-words text-muted-foreground" data-part="full-text">
                {text}
              </p>
            ) : null}
            {answer === null ? null : (
              <p className="whitespace-pre-wrap break-words" data-part="answer">
                {answer}
              </p>
            )}
            {reason === undefined ? null : (
              <p className="text-xs text-muted-foreground" data-part="reason">
                {reason}
              </p>
            )}
          </CollapsibleContent>
        ) : null}
      </Collapsible>
    </div>
  );
}

/** A task the conversation filed (`workforce:task`), opening the task. */
export function TaskLine({ item }: { item: DataItem }) {
  const { openTask } = useLineContext();
  const { name, avatar } = useWorker();
  const value = item.value as Partial<FiledTaskValue>;
  const said = value.assignee === undefined ? "Filed a task" : `Filed a task for ${name(value.assignee)}`;
  const taskId = value.taskId;
  return (
    <Row
      label={`${said}: ${value.title ?? ""}`}
      onOpen={taskId === undefined || openTask === undefined ? undefined : () => openTask(taskId)}
      data-line="task"
      data-task-id={taskId ?? ""}
      className={cn(ROW, "border-border bg-card/60")}
    >
      {value.assignee === undefined ? null : avatar(value.assignee)}
      <span className="shrink-0">{said}:</span>{" "}
      <span className="min-w-0 flex-1 truncate">{value.title}</span>
    </Row>
  );
}

/** A task the conversation filed ended (`workforce:result`): one line under the worker that ran it, opening the task. */
export function ResultLine({ item }: { item: DataItem }) {
  const { openTask } = useLineContext();
  const { name, avatar } = useWorker();
  const value = item.value as Partial<TaskResultValue>;
  const from = value.from ?? "";
  const failed = value.ending === "errored";
  const cancelled = value.ending === "cancelled";
  const said = `${from === "" ? "The task" : name(from)} ${failed ? "couldn't finish" : cancelled ? "was cancelled" : "finished"}: ${value.title ?? ""}`;
  const taskId = value.taskId;
  return (
    <Row
      label={said}
      onOpen={taskId === undefined || openTask === undefined ? undefined : () => openTask(taskId)}
      data-line="result"
      data-task-id={taskId ?? ""}
      data-status={failed ? "failed" : cancelled ? "cancelled" : "done"}
      className={cn(ROW, "border-dashed border-success/60 bg-success/5")}
    >
      {from === "" ? null : avatar(from)}
      <span className={cn("min-w-0 truncate", failed && "text-destructive")}>{said}</span>
      {/* What it came back with, cut to the line; the whole of it is the task's. */}
      <span className="min-w-0 flex-1 truncate text-muted-foreground">{value.text}</span>
    </Row>
  );
}

/** Whether a message item is a task's brief rather than a line someone wrote. */
export function isTaskBrief(item: { type: string; metadata?: Readonly<Record<string, unknown>> }): boolean {
  return item.type === "message" && taskBriefOf(item) !== undefined;
}

type MessageRenderer = ComponentType<{ item: MessageItem; line?: ItemLine }>;

/**
 * A collapsible's trigger: `children`, then a chevron that points right while
 * closed and down while open. The chevron turns on the trigger's own
 * `data-state`, through a class written out whole so Tailwind generates it, so
 * any collapsible header can use this trigger without naming its group.
 */
export function FoldTrigger({ className, children, ...props }: ComponentProps<typeof CollapsibleTrigger>) {
  return (
    <CollapsibleTrigger className={cn("group/fold-trigger", className)} {...props}>
      {children}
      <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 transition-transform group-data-[state=open]/fold-trigger:rotate-90" />
    </CollapsibleTrigger>
  );
}

/** One folded line over `Message`'s drawing of `item`: what the fold says, then the message once opened. */
function Fold({ kind, item, line, Message, children, ...data }: { kind: string; item: MessageItem; line?: ItemLine; Message: MessageRenderer; children: ReactNode } & Record<`data-${string}`, string>) {
  return (
    <Collapsible className="group/fold not-prose w-full" data-line={kind} {...data}>
      <FoldTrigger className="inline-flex max-w-full items-center gap-1 text-left text-sm text-muted-foreground hover:text-foreground">{children}</FoldTrigger>
      <CollapsibleContent className="mt-1.5 ml-1 border-l pl-3 text-muted-foreground outline-none" data-part="body">
        <Message item={item} {...(line === undefined ? {} : { line })} />
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * A `message` renderer that folds the lines a session was handed rather than
 * written: a task's brief to one *Task brief* line, and a message the task's
 * filer or the board sent into the running task (`steerLineOf`) to one line
 * under who sent it, each opening to the message as `Message` draws it. Every
 * other message is `Message`'s. Call it once, at module level, beside the
 * registry.
 */
export function withBrief(Message: MessageRenderer): MessageRenderer {
  return function MessageOrBrief({ item, line }) {
    const steer = steerLineOf(item);
    if (steer !== undefined) {
      // Drawn as the sender's words alone: the lead that names them for the run is the line's label here.
      const words = { ...item, content: [{ type: "output_text", text: steer.words }] } as MessageItem;
      return (
        <Fold kind="steer" item={words} line={line} Message={Message} data-from={steer.from}>
          <MessageSquareIcon aria-hidden className="size-3.5 shrink-0" />
          <span className="shrink-0 font-medium text-foreground">From {steer.from === "filer" ? "the task's filer" : "the board"}</span>
          <span className="min-w-0 truncate group-data-[state=open]/fold:hidden" data-part="preview">
            {steer.words.split("\n").find((l) => l.trim() !== "") ?? ""}
          </span>
        </Fold>
      );
    }
    if (!isTaskBrief(item)) return <Message item={item} {...(line === undefined ? {} : { line })} />;
    return (
      <Fold kind="brief" item={item} line={line} Message={Message}>
        <span className="truncate">Task brief</span>
      </Fold>
    );
  };
}

/**
 * Workforce's lines for a registry's `data` slot, by `dataType`. Keep the
 * registry at module level, not built per render.
 */
export const workforceLineRenderers: Readonly<Record<string, ComponentType<{ item: DataItem }>>> = {
  [RECEIVED_MESSAGE_DATA_TYPE]: ReceivedLine,
  [SENT_MESSAGE_DATA_TYPE]: SentLine,
  [FILED_TASK_DATA_TYPE]: TaskLine,
  [TASK_RESULT_DATA_TYPE]: ResultLine,
};

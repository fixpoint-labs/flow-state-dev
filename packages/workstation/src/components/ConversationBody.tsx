/**
 * One conversation as the user reads it and writes in it: its lines, what the worker is doing now,
 * and the message box. Workstation's own conversation puts a teammate's header over it
 * (`Conversation`), and a plugin's screen has it beside its own content (`PluginChat`).
 */
import { FlowProvider, useInterruptKeys, useJumpToLatest, type ItemLine, type RendererRegistry } from "@flow-state-dev/react";
import { Fragment, useCallback, useContext, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import type { FileContent, MessageItem } from "@flow-state-dev/core/items";
import { suspendForUserKindOf } from "@flow-state-dev/core/types";
import { errorText } from "@flow-state-dev/core/helpers";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { FILED_TASK_DATA_TYPE, SENT_MESSAGE_DATA_TYPE, type FiledTaskValue, type RosterEntry, type SentMessageValue } from "@flow-state-dev/workforce/browser";
import { isFeedStale, STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import { ConversationScrollButton } from "@flow-state-dev/ui/components/conversation.tsx";
import { LineContext, stillRunningLine, type LineContextValue } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { useAppClient, useConversation, useConversationCalls, useTasks } from "../app";
import { dayLabel } from "../lib/day-label";
import type { Look } from "../lib/looks";
import { displayName, isTeammate } from "../lib/roster";
import { answeringStep, answeringText, turnStartedAt } from "../lib/status";
import { ANSWERED_LINES_MAX, pendingFor, useTalk } from "../lib/talk";
import { taskStatus, workerOf } from "../lib/task";
import { WAITING_CARD_DATA_TYPE } from "../lib/waiting-card";
import { useNow } from "../lib/use-watch";
import { cn } from "../lib/utils";
import { Avatar } from "./Avatar";
import { Chapters, chaptersOf } from "./Chapters";
import { Composer } from "./Composer";
import { Divider } from "./Divider";
import { SaidAt } from "./LineTime";
import { drawsLine, LaterMessages, Line, textOf, ToolCallsOf, useLinesNames, workstationRenderers } from "./lines";
import { LoadEarlier } from "./LoadEarlier";
import { answerIn } from "./Popups";
import { ReplyButtonsProvider } from "./ReplyButtons";
import { StepWords, wordsNow } from "./step-words";
import { PullRequestStatesProvider } from "./TaskResult";
import { toldOnce } from "./told-once";
import { WaitingCard } from "./WaitingCard";
import { WorkingDots } from "./WorkingDots";

/** Gap above a risen user line, matching the feed's `pt-16` and the floating `ConversationNotch`. */
export const NOTCH_GAP_ABOVE_LINE = 64;
/** The same with nothing floating over the lines. */
const GAP_ABOVE_LINE = 16;

/** The ids of the messages the worker's sent lines sent. */
const sentIds = (lines: readonly ItemLine[]) =>
  lines.flatMap((line) => (line.kind === "data" && line.item.dataType === SENT_MESSAGE_DATA_TYPE && typeof (line.item.value as Partial<SentMessageValue>)?.messageId === "string" ? [(line.item.value as SentMessageValue).messageId!] : []));

const NO_LINES: readonly ItemLine[] = [];
const NONE_PARKED: readonly string[] = [];

/** The turns that wait for another teammate's answer, by their last word on it. */
export function parkedOn(lines: readonly ItemLine[]): readonly string[] {
  const parked = new Set<string>();
  for (const line of lines) {
    if (line.kind === "suspension" && suspendForUserKindOf(line.item) === undefined && line.resolution === undefined) parked.add(line.requestId);
    else if (line.kind === "stopped" || line.kind === "failed") parked.delete(line.requestId);
  }
  return [...parked];
}

/** An answer is one message, opened before its turn's first tool runs, so it stands before the steps that led to it. Here each comes after them. */
export function stepsFirst(lines: readonly ItemLine[]): readonly ItemLine[] {
  const lastSteps = new Map(lines.flatMap((line, at) => (line.kind === "steps" ? [[line.requestId, { line, at }] as const] : [])));
  const held = new Map<ItemLine, ItemLine[]>();
  const out: ItemLine[] = [];
  lines.forEach((line, i) => {
    const steps = lastSteps.get(line.requestId);
    if (line.kind === "assistant" && steps !== undefined && steps.at > i) held.set(steps.line, [...(held.get(steps.line) ?? []), line]);
    else out.push(line, ...(held.get(line) ?? []));
  });
  return held.size === 0 ? lines : out;
}
const runsTool = (line: ItemLine | undefined) => line?.kind === "steps" && line.items.some((item) => item.type === "tool_output" && item.status === "in_progress");
/** Whether the running turn's answer, drawn last, is being written. Its message is opened before the first tool runs, so one with no words yet hasn't begun. */
export function writesAnswer(said: readonly ItemLine[]): boolean {
  const last = stepsFirst(said).at(-1);
  return last?.kind === "assistant" && !runsTool(said.at(-1)) && textOf(last.item) !== "";
}

/** What a plugin put before the user's words when it sent them, to be said over them instead. */
export type ReadSent = (text: string) => { readonly about?: ReactNode; readonly words: string };

/** A line of the user's with what `read` takes off it gone, one object per line so it isn't drawn again with each word of a reply. */
const readLines = new WeakMap<ItemLine, { read: ReadSent; line: ItemLine; about: ReactNode }>();
function readAbouts(lines: readonly ItemLine[], read: ReadSent | undefined): { lines: readonly ItemLine[]; abouts: ReadonlyMap<string, ReactNode> } {
  const abouts = new Map<string, ReactNode>();
  if (read === undefined) return { lines, abouts };
  const out = lines.map((line) => {
    if (line.kind !== "user") return line;
    let kept = readLines.get(line);
    if (kept?.read !== read) {
      let about: ReactNode;
      const item = line.item as MessageItem;
      const content = item.content.flatMap((part) => {
        if (!("text" in part) || typeof part.text !== "string") return [part];
        const said = read(part.text);
        about ??= said.about;
        return said.words === "" ? [] : [{ ...part, text: said.words }];
      });
      kept = { read, about, line: { ...line, item: { ...item, content } } as ItemLine };
      readLines.set(line, kept);
    }
    if (kept.about !== undefined) abouts.set(line.id, kept.about);
    return kept.line;
  });
  return { lines: out, abouts };
}

/** Plugins' buttons under each reply. None beside a plugin's own content, which has its own. */
const WithReplyButtons = ({ sessionId, children, workerId }: { workerId: string; sessionId: string | undefined; children: ReactNode }) =>
  sessionId === undefined ? children : <ReplyButtonsProvider workerId={workerId} sessionId={sessionId}>{children}</ReplyButtonsProvider>;

type Box = ComponentProps<typeof Composer>;

/**
 * New content settles in place: the list follows it only while you are at
 * the end, and offers *Jump to latest* when you have scrolled up. Each line you
 * sent is a chapter, listed from the ticks in the top left corner (`Chapters`). A task card
 * is drawn at its full size the moment it is filed, before its row arrives,
 * and "is answering" shows only until the turn's answer text starts. A
 * message another worker sent that waits for the current answer shows as a
 * pending line until it lands.
 *
 * Stop, beside Send, stops every turn the worker is answering; so do Esc twice
 * and Cmd/Ctrl+., from anywhere on the page, never one Esc. With a conversation
 * open in a sheet over this one, the keys are that one's. A stopped turn leaves
 * its line in the conversation, and the newest one says how much background
 * work still runs while nothing came after it.
 */
export function ConversationBody({
  worker, sessionId, workers, nameOf, lookOf, isCoding, openTask, openMessage, onViewTasks, top, empty, composer, children,
  name, flow: runsOn, beside = false, log, people, renderers = workstationRenderers, readSent, onSend, onStop, busy = false,
}: {
  worker: RosterEntry;
  /** The session it shows; none until the first line is sent. */
  sessionId: string | undefined;
  workers: readonly RosterEntry[];
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  /** The worker is the one coding tasks run on, not a teammate. */
  isCoding: (id: string) => boolean;
  /** Open a task it filed. Stable, as `openMessage` is: every line reads them. */
  openTask: (taskId: string) => void;
  /** Open a message it sent; without it, a message opens only in place. */
  openMessage?: LineContextValue["openMessage"];
  /** Show where this conversation's tasks are listed. */
  onViewTasks?: () => void;
  /** What floats over the lines. */
  top?: ReactNode;
  /** Shown while nothing was said. */
  empty?: ReactNode;
  /** The message box's own. */
  composer?: Partial<Pick<Box, "draft" | "seed" | "prefill" | "onPrefilled" | "codingOff" | "sessionMenu" | "label" | "placeholder" | "about" | "tools" | "notes" | "files">>;
  /** Drawn after the last line. */
  children?: ReactNode;
  /** What the worker is called here, when that isn't its name. */
  name?: string;
  /** The flow `sessionId` runs on, when the page didn't open it. */
  flow?: string;
  /** It stands beside something else, in a narrow place: no chapters, and less around it. */
  beside?: boolean;
  /** What a screen reader calls the lines. */
  log?: string;
  /** Who is in it, when several speak: the box offers them after an `@`, and each says themselves that they are answering. */
  people?: Box["people"];
  /** How its lines are drawn. */
  renderers?: RendererRegistry;
  readSent?: ReadSent;
  /** Sends a line, in place of the plain send to the session. */
  onSend?: (text: string, files: FileContent[], originals: File[]) => Promise<void>;
  /** Stops what `busy` says runs elsewhere. */
  onStop?: () => Promise<unknown>;
  /** Something answers that isn't a turn of this session. */
  busy?: boolean;
}) {
  const gap = beside ? GAP_ABOVE_LINE : NOTCH_GAP_ABOVE_LINE;
  const { workforce } = useAppClient();
  const words = useContext(StepWords);
  const calls = useConversationCalls();
  const followed = useConversation(sessionId);
  const view = followed?.view;
  // What the conversation's feed last heard from the server; a stale one greys the status and stops its clock.
  const connection = followed?.connection ?? "connecting";
  const stale = isFeedStale(connection);
  const mark = followed?.mark;
  // The flow the conversation runs on: what an approval's answer goes through (react's `useApproval`).
  const { conversations } = useAppClient();
  // A session beside the main one is on the worker's own flow: the view lists no other.
  const flow = runsOn ?? (sessionId === undefined ? undefined : conversations.flows.get(sessionId)) ?? worker.flow;
  const said = view?.lines ?? NO_LINES;
  const { lines, abouts } = useMemo(() => readAbouts(beside ? stepsFirst(said) : said, readSent), [said, beside, readSent]);
  // The worker's open messages, and the answers to the newest lines it sent: an older line shows no status, never a wrong one.
  const answered = sentIds(lines).slice(-ANSWERED_LINES_MAX);
  const talk = useTalk(worker.id, answered) ?? [];
  const running = view?.running ?? false;
  // A turn that stopped for another teammate's answer goes on by itself: nothing for the user to answer, and something to stop.
  const parked = useMemo(() => (beside ? parkedOn(lines) : NONE_PARKED), [beside, lines]);
  // Another worker's message waits in the one session it was sent to.
  const pending = pendingFor(worker.id, talk, lines, view?.since).filter((m) => m.toSession === sessionId);
  // What is on screen: a line the lab draws as nothing neither ends an answer nor fills the conversation.
  const drawn = useMemo(() => lines.filter(drawsLine), [lines]);
  const last = drawn[drawn.length - 1];
  // An answer on screen, written or being written, is the sign it is answering; the line shows only before one starts.
  const answering = running && people === undefined && !(beside ? writesAnswer(said.filter(drawsLine)) : last?.kind === "assistant");
  // What it is doing while it answers; a stale feed can't say, so the line falls back to "is answering".
  // A step's target is a roster name only: an id the roster doesn't know names no one.
  const rosterName = useCallback((id: string) => {
    const found = workers.find((w) => w.id === id);
    return found === undefined ? undefined : displayName(found);
  }, [workers]);
  const step = answering && !stale ? answeringStep(beside ? said : drawn, rosterName) : undefined;
  // Its turn's clock, as a running task card's: it counts only while the turn runs live, never while it waits on you.
  const now = useNow(1_000, step !== undefined && !step.needsYou);
  const feed = useJumpToLatest({ resetKey: sessionId, gapAboveLine: gap, follow: true });
  const { ref: feedRef } = feed;
  // The scrolling element, for the chapters beside it as well as the feed.
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLElement | null) => {
    feedRef(node);
    setScroller(node);
  }, [feedRef]);
  const chapters = useMemo(() => chaptersOf(drawn), [drawn]);
  const stoppable = running || parked.length > 0 || (busy && onStop !== undefined);
  const stopping = view?.stopping ?? false;
  // Why the server refused the last Stop, shown beside the button until the next one.
  const [stopRefused, setStopRefused] = useState<string>();
  const stop = useCallback(() => {
    setStopRefused(undefined);
    Promise.all([
      ...(onStop === undefined ? [] : [onStop()]),
      ...(sessionId === undefined ? [] : [calls.stop(sessionId), ...parked.map((id) => workforce.stopRun(sessionId, id))]),
    ]).catch((error: unknown) => setStopRefused(errorText(error)));
  }, [calls, workforce, sessionId, onStop, parked]);
  // On the document, so the keys work wherever focus is; a popup's Esc arrives already spent.
  // Every conversation on the page hears them, and only the one in front is meant.
  const keys = useInterruptKeys({ enabled: stoppable && !stopping, onInterrupt: () => { if (!isCovered(scroller)) stop(); }, target: "document" });
  const workerName = name ?? displayName(worker);
  const backgroundRunning = view?.backgroundRunning ?? undefined;
  const talkKey = answered.map((id) => `${id}:${answerIn(talk, id)}`).join(",");
  const names = useLinesNames(nameOf, lookOf, isCoding);
  const teammates = useMemo(
    () => workers.filter((w) => isTeammate(w) && w.id !== worker.id).map((w) => ({ id: w.id, name: displayName(w), face: <Avatar look={lookOf(w.id)} size="sm" /> })),
    [workers, worker.id, lookOf],
  );
  const runningLine = stillRunningLine(drawn, running);
  // What each line can do on this screen, one object while none of it changes, so a memoized line doesn't redraw.
  const screenOfLines = useMemo<LineContextValue>(
    () => ({
      who: workerName,
      ...names,
      sentStatusOf: (messageId) => (answered.includes(messageId) ? answerIn(talk, messageId) : undefined),
      openMessage,
      openTask,
      // Retry only the newest turn, and not while one runs: the engine runs a failed request again as a new one.
      ...(running || sessionId === undefined ? {} : { retry: (requestId: string) => calls.retry(sessionId, requestId) }),
      stillRunning: (lineId) => (lineId === runningLine ? backgroundRunning : undefined),
      onViewRunning: onViewTasks,
      readFile: calls.readFile,
      canAnswer: true,
    }),
    // `answered` and `talk` are left out: `talkKey` stands for them, and changes only when how a sent message stands does,
    // where the message log's array is new on every read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workerName, names, talkKey, openMessage, openTask, sessionId, running, calls, runningLine, backgroundRunning, onViewTasks],
  );

  const markAt = mark ? lines.findIndex((line) => line.id === mark.firstVerbatimLineId) : -1;
  // What the conversation's tasks wait on you for, each a card where it was asked; one you answered here keeps its line.
  const tasks = useTasks(sessionId).value;
  // Kept with the conversation they were given in: switching teammates shows none of another's.
  const [given, setGiven] = useState<{ session: string | undefined; all: Readonly<Record<string, Answered>> }>({ session: sessionId, all: {} });
  const answers = given.session === sessionId ? given.all : NONE_ANSWERED;
  // The first drawn line of each day, and its day's label.
  const days = useMemo(() => dayBreaks(drawn), [drawn]);
  const timed = useMemo(() => (beside ? timedLines(drawn.filter((line) => saysWhen(line, renderers))) : NONE_TIMED), [beside, drawn, renderers]);
  const waiting = useMemo(() => waitingCards(tasks ?? [], answers, lines, markAt), [tasks, answers, lines, markAt]);
  const { folded, later } = useMemo(() => toldOnce(lines, tasks, (line, i) => days.has(line.id) || i === markAt), [lines, tasks, days, markAt]);
  // One map while the exchanges stay as they are, so a message doesn't redraw with every word of a reply. What changes in one is how its wait stands.
  const laterKey = [...later].map(([id, items]) => `${id}:${items.map((item) => `${item.id} ${(item.value as Partial<SentMessageValue>).wait?.status}`).join("+")}`).join();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const laterMessages = useMemo(() => later, [laterKey]);
  const card = (w: Waiting) => (
    <div key={w.key} {...feed.line(w.key)}>
      <WaitingCard
        task={w.task}
        hold={w.hold}
        sessionId={sessionId!}
        who={isCoding(workerOf(w.task)) ? "The coding task" : nameOf(workerOf(w.task))}
        answered={answers[w.key]?.line}
        onAnswered={(line) => setGiven((was) => ({ session: sessionId, all: { ...(was.session === sessionId ? was.all : {}), [w.key]: { line, openedAt: w.openedAt, task: w.task } } }))}
        onOpen={() => openTask(w.task.id)}
      />
    </div>
  );
  // A lost feed may be out of date: the bot and the pill both drop to idle, the words stay, dimmed.
  return (
    <>
      {/* Its own stacking layer: what floats rises over the conversation only, and a popup or dialog drawn over the conversation covers it. */}
      <div className="relative isolate flex min-h-0 flex-1 flex-col">
        {top}
      {/* The session names the conversation's board, which a filed task's card reads. */}
      <FlowProvider flowKind={flow} sessionId={sessionId} renderers={renderers}>
        <LineContext.Provider value={screenOfLines}>
        <LaterMessages.Provider value={laterMessages}>
        <PullRequestStatesProvider tasks={tasks}>
        <WithReplyButtons workerId={worker.id} sessionId={beside ? undefined : sessionId}>
        <ToolCallsOf lines={lines}>
        {beside ? null : <Chapters chapters={chapters} scroller={scroller} gap={gap} atEnd={feed.atEnd} onPick={feed.show} />}
        <div ref={attach} data-scroller className={cn("relative flex-1 overflow-y-auto", beside ? "px-4 pt-4 pb-6" : "px-7 pt-16 pb-10")} {...(log === undefined ? {} : { role: "log", tabIndex: 0, "aria-label": log })}>
          <div data-column className="mx-auto flex max-w-(--thread-width) flex-col gap-3.5">
            <LoadEarlier load={view?.loadEarlier} />
            {drawn.length === 0 ? empty : null}
            {/* One keyed list, so a card stays mounted (and keeps your draft) when a new line moves it or it takes a line's place. */}
            {lines.flatMap((line, i) => {
              // A task line its review came straight after is that review, drawn in its place.
              const review = waiting.instead.get(line.id);
              return [
                ...(waiting.before.get(i) ?? []).map(card),
                <Fragment key={line.id}>
                  {days.get(line.id) === undefined ? null : <Divider label={days.get(line.id)!} data-day="" />}
                  {i === markAt && mark ? (
                    <Divider label={mark.summarized ? "Earlier turns summarized" : "Earlier turns out of view"} />
                  ) : null}
                  {/* A line its renderer draws nothing for takes no room, and one an entry above tells isn't drawn. */}
                  {review || folded.has(line.id) ? null : (
                    <div
                      // Each line of yours starts a turn: the space around it is what separates one from the next.
                      className={cn("group/line empty:hidden", line.kind === "user" && "mt-7 mb-3 first:mt-0", i < markAt && "opacity-60")}
                      {...(timed.has(line.id) ? { "data-timed": "" } : {})}
                      data-in-window={markAt < 0 || i >= markAt ? "true" : "false"}
                      {...feed.line(line.id)}
                      {...(line.kind === "user" ? feed.mine(line.id) : {})}
                    >
                      {abouts.has(line.id) ? <p className="mb-1 text-right text-xs text-text-3">{abouts.get(line.id)}</p> : null}
                      {/* Nothing but what the plugin put there: what it says over the line is all there is. */}
                      {abouts.has(line.id) && (line as { item: MessageItem }).item.content.length === 0 ? null : (
                        <SaidAt.Provider value={beside && saysWhen(line, renderers) ? lineTime(line) : undefined}>
                          <Line line={line} />
                        </SaidAt.Provider>
                      )}
                    </div>
                  )}
                </Fragment>,
                ...(review ? [card(review)] : []),
              ];
            }).concat((waiting.before.get(lines.length) ?? []).map(card))}
            {parked.length > 0 && !answering ? (
              <div role="status" data-chat-activity className="flex w-fit items-center gap-2 text-xs text-muted-foreground">
                <WorkingDots move="gather" />
                {workerName} · waiting for a teammate's answer
              </div>
            ) : null}
            {answering ? (
              <div role="status" data-chat-activity className={cn("flex w-fit items-center gap-2 text-xs", step?.needsYou && !stale ? "rounded-lg bg-attention px-3 py-2 text-attention-foreground" : (step?.tone ?? "text-muted-foreground"), stale && STALE_CLASS)}>
                {/* Blue means live: a turn waiting on you gets the highlighter pill and no dots. */}
                {step?.needsYou ? null : <WorkingDots move={step?.move} />}
                {step === undefined ? `${workerName} is answering…` : `${workerName} · ${answeringText({ ...step, text: wordsNow(said, words) ?? step.text }, turnStartedAt(drawn), now)}`}
              </div>
            ) : null}
            {pending.map((m) => (
              <div
                key={m.id}
                data-pending={m.id}
                className="w-fit rounded-md border border-dashed border-attention bg-attention/15 px-3 py-1.5 font-mono text-xs text-foreground"
              >
                ← {nameOf(m.from)} {m.inReplyTo ? "replied" : "sent a message"} · {workerName} reads it {running ? "after this turn" : "next"}
              </div>
            ))}
            {children}
          </div>
          <ConversationScrollButton feed={feed} className="size-8" />
        </div>
        </ToolCallsOf>
        </WithReplyButtons>
        </PullRequestStatesProvider>
        </LaterMessages.Provider>
        </LineContext.Provider>
      </FlowProvider>
      </div>
      <Composer
        {...composer}
        draft={composer?.draft ?? sessionId ?? worker.id}
        sessionId={sessionId}
        workerName={workerName}
        compact={beside}
        people={people}
        teammates={teammates}
        running={stoppable}
        stopping={stopping}
        stopRefused={stopRefused}
        armed={keys.armed}
        onStop={stop}
        uploader={calls}
        onSend={async (text, attachments, originals) => {
          // Your own line takes you to the end, wherever you had scrolled to.
          feed.sent();
          if (onSend !== undefined) await onSend(text, attachments, originals);
          else if (sessionId !== undefined) await calls.send(sessionId, text, attachments);
        }}
      />
    </>
  );
}

/** Whether a sheet or window over the page holds a conversation of its own, and this one isn't in it. */
function isCovered(scroller: HTMLElement | null): boolean {
  const front = [...document.querySelectorAll("[role=dialog] [data-scroller]")].at(-1)?.closest("[role=dialog]");
  return front != null && !front.contains(scroller);
}

/** When a line was written: its item's time, or its first step's; `undefined` when it carries none. */
function lineTime(line: ItemLine): number | undefined {
  const ts = line.kind === "steps" ? line.items[0]?.ts : "item" in line ? line.item.ts : undefined;
  return typeof ts === "number" && Number.isFinite(ts) && ts > 0 ? ts : undefined;
}

/** The lines that start a day, by id, with the day's label: the first timed line of each day. */
function dayBreaks(lines: readonly ItemLine[], now: number = Date.now()): Map<string, string> {
  const breaks = new Map<string, string>();
  let last: string | undefined;
  for (const line of lines) {
    const ts = lineTime(line);
    if (ts === undefined) continue;
    const day = new Date(ts).toDateString();
    if (day !== last) breaks.set(line.id, dayLabel(ts, now));
    last = day;
  }
  return breaks;
}

const NONE_TIMED: ReadonlySet<string> = new Set();

/** Whether `line` says when it was: the user's words, an answer, and what a plugin draws itself. The rest say it their own way, or are only on the way to an answer. */
const saysWhen = (line: ItemLine, { data }: RendererRegistry) =>
  line.kind === "user" || line.kind === "assistant" || (line.kind === "data" && data?.[line.item.dataType] !== workstationRenderers.data?.[line.item.dataType]);

/** The lines, by id, whose time is in view without pointing at them: a day's first, and each that a minute or more passed before. */
export function timedLines(lines: readonly ItemLine[]): ReadonlySet<string> {
  const timed = new Set<string>();
  let last: number | undefined;
  for (const line of lines) {
    const ts = lineTime(line);
    if (ts === undefined) continue;
    if (last === undefined || ts - last >= 60_000 || new Date(ts).toDateString() !== new Date(last).toDateString()) timed.add(line.id);
    last = ts;
  }
  return timed;
}

/** No answers given yet: one object, so the cards' read doesn't change for a new empty one. */
const NONE_ANSWERED: Readonly<Record<string, Answered>> = {};

/** A card's hold you answered here: the line it keeps, and where it stood. */
type Answered = { line: string; openedAt: number; task: CodingBoardTask };

/** One card in the conversation: the task, its open hold (none once answered), and when it was asked. */
export type Waiting = { key: string; task: CodingBoardTask; hold: InboxHold | undefined; openedAt: number };

/** Where the cards are drawn: before the line at each index (`lines.length` for the end), or in place of a task's own line, by its id. */
export type WaitingSlots = { before: ReadonlyMap<number, readonly Waiting[]>; instead: ReadonlyMap<string, Waiting> };

/**
 * The cards the conversation draws for what its tasks wait on you for: each
 * open hold of each running task, and each hold answered here, drawn before the
 * first line written after it was asked (at the end when none was), or, when a
 * later reply showed the task's card (`WAITING_CARD_DATA_TYPE`), in the newest
 * reply that did: the card moves there, so one wait is never two cards. An open
 * review with nothing on screen between it and its task's own line (no drawn
 * line, no other card, not the divider drawn before line `markAt`) takes that
 * line's place: the task's start and end with nothing between are one thing.
 * With something between, both stay, the start and the end of the work. Each
 * card is in exactly one slot.
 */
export function waitingCards(
  tasks: readonly CodingBoardTask[],
  answers: Readonly<Record<string, Answered>>,
  lines: readonly ItemLine[],
  markAt: number,
): WaitingSlots {
  const open = tasks.flatMap((task) =>
    taskStatus(task) === "running" ? task.asks.map((hold) => ({ key: `${task.id}:${hold.id}`, task, hold: hold as InboxHold, openedAt: hold.openedAt })) : [],
  );
  const done = Object.entries(answers)
    .filter(([key]) => !open.some((w) => w.key === key))
    .map(([key, a]) => ({ key, task: a.task, hold: undefined, openedAt: a.openedAt }));
  // Where a reply last showed each task's card.
  const shown = new Map<string, number>();
  lines.forEach((line, i) => {
    if (line.kind !== "data" || line.item.dataType !== WAITING_CARD_DATA_TYPE) return;
    const { taskId } = line.item.value as { taskId?: string };
    if (taskId !== undefined) shown.set(taskId, i);
  });
  const placed = [...open, ...done]
    .map((w) => {
      const after = lines.findIndex((line) => (lineTime(line) ?? 0) > w.openedAt);
      return { ...w, at: Math.max(after < 0 ? lines.length : after, shown.get(w.task.id) ?? 0) };
    })
    .sort((a, b) => a.openedAt - b.openedAt);
  const before = new Map<number, Waiting[]>();
  const instead = new Map<string, Waiting>();
  placed.forEach(({ at, ...w }, n) => {
    const filed =
      w.hold?.ask.kind === "review"
        ? lines.findIndex((line) => line.kind === "data" && line.item.dataType === FILED_TASK_DATA_TYPE && (line.item.value as Partial<FiledTaskValue>)?.taskId === w.task.id)
        : -1;
    const alone =
      filed >= 0 &&
      filed < at &&
      !lines.slice(filed + 1, at).some(drawsLine) &&
      // The window's divider, drawn before its first line.
      !(markAt > filed && markAt < at) &&
      // A card drawn after the task's line and before this one: at a later line, or at this one's and opened first.
      !placed.some((other, m) => m !== n && ((other.at > filed && other.at < at) || (other.at === at && m < n)));
    if (alone) instead.set(lines[filed]!.id, w);
    else before.set(at, [...(before.get(at) ?? []), w]);
  });
  return { before, instead };
}

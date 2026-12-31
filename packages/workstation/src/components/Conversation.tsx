import { FlowProvider, useInterruptKeys, useJumpToLatest, type ItemLine } from "@flow-state-dev/react";
import { EllipsisIcon } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  FILED_TASK_DATA_TYPE,
  RECEIVED_MESSAGE_DATA_TYPE,
  SENT_MESSAGE_DATA_TYPE,
  TASK_RESULT_DATA_TYPE,
  type FiledTaskValue,
  type RosterEntry,
  type SentMessageValue,
  type TaskResultValue,
} from "@flow-state-dev/workforce/browser";
import type { AppContext } from "../../flows/lab-context.mts";
import { useAppClient, useConversation, useConversationCalls, useTasks } from "../app";
import { emptyLine, ownTeamFirst, starterLines } from "../lib/first-run";
import type { Look } from "../lib/looks";
import { displayName, settingOf } from "../lib/roster";
import { dayLabel } from "../lib/day-label";
import { answeringStep, answeringText, PLAIN, turnStartedAt, useStatus } from "../lib/status";
import { useNow } from "../lib/use-watch";
import { moveOf } from "../lib/working-move";
import { ANSWERED_LINES_MAX, pendingFor, useTalk } from "../lib/talk";
import { cn } from "../lib/utils";
import { ConversationNotch } from "./ConversationNotch";
import { Composer } from "./Composer";
import { Chapters, chaptersOf } from "./Chapters";
import { Divider } from "./Divider";
import { EditTeammateDialog } from "./EditTeammateDialog";
import { namesGateway } from "../../server/model-list.ts";
import { ConnectionBanner, isFeedStale, STALE_CLASS } from "@flow-state-dev/ui/components/connection-banner.tsx";
import type { HarnessReadinessChipRow } from "@flow-state-dev/ui/components/harness-readiness.tsx";
import { ConversationScrollButton } from "@flow-state-dev/ui/components/conversation.tsx";
import { LoadEarlier } from "./LoadEarlier";
import { LineContext, stillRunningLine, type LineContextValue } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { drawsLine, Line, workstationRenderers, ToolCallsOf, useLinesNames } from "./lines";
import { answerIn, type Popup } from "./Popups";
import { ReplyButtonsProvider } from "./ReplyButtons";
import { PullRequestStatesProvider } from "./TaskResult";
import { WaitingCard } from "./WaitingCard";
import { WorkingDots } from "./WorkingDots";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useDelegates } from "../lib/coders";
import type { InboxHold } from "@flow-state-dev/orchestration/inbox";
import { taskStatus, workerOf } from "../lib/task";
import { errorText } from "@flow-state-dev/core/helpers";

/** Nobody to hand work to, as before the first read. */
const NONE: readonly RosterEntry[] = [];

/** A borderless button in the conversation's header. */
const HEADER_BUTTON =
  "h-7 shrink-0 rounded-md border border-transparent px-2.5 text-sm font-medium text-text-2 hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

/** Gap above a risen user line, matching the feed's `pt-16` and the floating `ConversationNotch`. */
export const NOTCH_GAP_ABOVE_LINE = 64;

/** The ids of the messages the worker's sent lines sent. */
const sentIds = (lines: readonly ItemLine[]) =>
  lines.flatMap((line) => (line.kind === "data" && line.item.dataType === SENT_MESSAGE_DATA_TYPE && typeof (line.item.value as Partial<SentMessageValue>)?.messageId === "string" ? [(line.item.value as SentMessageValue).messageId!] : []));

/**
 * The center: one of the worker's sessions, the one that is open. A divider marks where the turns
 * the worker reads word for word begin. A message another worker sent that
 * waits for the current answer shows as a pending line until it lands. The
 * header is a notch over the top of the conversation (`ConversationNotch`):
 * the teammate and its status, opening to its description, settings, coders
 * and *Edit teammate*, which opens the rename-and-instructions form (with
 * *Reset to default* on a file's teammate you edited). A teammate the user
 * hired also gets *Fire* in the notch's ⋯ menu, which asks first in a row above
 * the conversation, with Keep focused, so a stray Enter keeps the teammate.
 *
 * New content settles in place: the list follows it only while you are at
 * the end, and offers *Jump to latest* when you have scrolled up. Each line you
 * sent is a chapter, listed from the ticks in the top left corner (`Chapters`). A task card
 * is drawn at its full size the moment it is filed, before its row arrives,
 * and "is answering" shows only until the turn's answer text starts.
 *
 * Stop, beside Send, stops every turn the worker is answering; so do Esc twice
 * and Cmd/Ctrl+., from anywhere on the page, never one Esc. A stopped turn
 * leaves its line in the conversation, and the newest one says how much
 * background work still runs while nothing came after it.
 */
export function Conversation({
  worker,
  sessionId,
  nameOf,
  lookOf,
  isCoding,
  onFire,
  onOpen,
  prefill,
  onPrefilled,
  workers = [],
  context,
  harnesses,
  onRecheck,
  onViewTasks,
  pin,
  sessionMenu,
}: {
  worker: RosterEntry;
  /** The roster as read: an empty conversation names the worker's delegates from it. */
  workers?: readonly RosterEntry[];
  /** What the lab works on and with; drawn over the conversation. */
  context?: AppContext;
  harnesses?: HarnessReadinessChipRow[];
  onRecheck?: () => Promise<unknown>;
  sessionId: string;
  nameOf: (id: string) => string;
  lookOf: (id: string) => Look;
  /** The worker is the one coding tasks run on, not a teammate. */
  isCoding: (id: string) => boolean;
  onFire: () => Promise<void>;
  /** Open a popup over the conversation: a task it filed, or a message it sent. */
  onOpen: (popup: Popup) => void;
  /** Words a popup's follow-up adds to this conversation's composer, once per `n`. */
  prefill?: { text: string; n: number };
  /** Called once the composer took `prefill`'s words. */
  onPrefilled?: () => void;
  /** Show where this conversation's tasks are listed. */
  onViewTasks?: () => void;
  /** Whether what is open (this teammate, or one of its sessions) is pinned to the rail, and the header's Pin / Unpin; no button without it. */
  pin?: { readonly what: "teammate" | "session"; readonly pinned: boolean; readonly onToggle: () => void };
  /** The composer's menu of the teammate's sessions; none without it. */
  sessionMenu?: ReactNode;
}) {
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
  const flow = conversations.flows.get(sessionId) ?? worker.flow;
  const lines = view?.lines ?? [];
  // The worker's open messages, and the answers to the newest lines it sent: an older line shows no status, never a wrong one.
  const answered = sentIds(lines).slice(-ANSWERED_LINES_MAX);
  const talk = useTalk(worker.id, answered) ?? [];
  const running = view?.running ?? false;
  // Another worker's message waits in the one session it was sent to.
  const pending = pendingFor(worker.id, talk, lines, view?.since).filter((m) => m.toSession === sessionId);
  const status = useStatus(worker.id, sessionId, nameOf, isCoding, stale);
  const [panel, setPanel] = useState<"fire" | "edit">();
  // The header's ⋯ menu, and its button, where focus goes back to after Keep.
  const [menu, setMenu] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  // The notch's own button, where focus goes when ⋯ closed with the notch.
  const notchToggle = useRef<HTMLButtonElement>(null);
  // Who this conversation can hand work to now, as the board checks a filing: the view reads what it reads.
  const listed = useDelegates(worker, sessionId, workers);
  const delegates = useMemo(() => ownTeamFirst(listed.list ?? NONE, context), [listed.list, context]);
  // A starter line picked from the empty conversation: the composer takes it as its text, and nothing is sent.
  const [seed, setSeed] = useState<{ text: string; at: number }>();
  const keep = useRef<HTMLButtonElement>(null);
  // Keep (or Esc) closes the fire confirmation and puts focus back on the header's ⋯, where Fire was picked.
  const keepWorker = () => {
    setPanel(undefined);
    // A click on Keep can close the notch, taking ⋯ with it: then the notch's button takes focus.
    (moreButton.current?.isConnected ? moreButton.current : notchToggle.current)?.focus();
  };
  useEffect(() => {
    if (panel === "fire") keep.current?.focus();
  }, [panel]);
  // What is on screen: a line the lab draws as nothing neither ends an answer nor fills the conversation.
  const drawn = useMemo(() => lines.filter(drawsLine), [lines]);
  const last = drawn[drawn.length - 1];
  // An answer on screen, written or being written, is the sign it is answering; the line shows only before one starts.
  const answering = running && last?.kind !== "assistant";
  // What it is doing while it answers; a stale feed can't say, so the line falls back to "is answering".
  // A step's target is a roster name only: an id the roster doesn't know names no one.
  const rosterName = useCallback((id: string) => {
    const found = workers.find((w) => w.id === id);
    return found === undefined ? undefined : displayName(found);
  }, [workers]);
  const step = answering && !stale ? answeringStep(drawn, rosterName) : undefined;
  // Its turn's clock, as a running task card's: it counts only while the turn runs live, never while it waits on you.
  const now = useNow(1_000, step !== undefined && !step.needsYou);
  const feed = useJumpToLatest({ resetKey: sessionId, gapAboveLine: NOTCH_GAP_ABOVE_LINE, follow: true });
  const { ref: feedRef } = feed;
  // The scrolling element, for the chapters beside it as well as the feed.
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const attach = useCallback((node: HTMLElement | null) => {
    feedRef(node);
    setScroller(node);
  }, [feedRef]);
  const chapters = useMemo(() => chaptersOf(drawn), [drawn]);
  const stopping = view?.stopping ?? false;
  // Why the server refused the last Stop, shown beside the button until the next one.
  const [stopRefused, setStopRefused] = useState<string>();
  const stop = useCallback(() => {
    setStopRefused(undefined);
    calls.stop(sessionId).catch((error: unknown) => setStopRefused(errorText(error)));
  }, [calls, sessionId]);
  // On the document, so the keys work wherever focus is; a popup's Esc arrives already spent.
  const keys = useInterruptKeys({ enabled: running && !stopping, onInterrupt: stop, target: "document" });
  const workerName = displayName(worker);
  const model = settingOf(worker, "model") ?? context?.model;
  const backgroundRunning = view?.backgroundRunning ?? undefined;
  const talkKey = answered.map((id) => `${id}:${answerIn(talk, id)}`).join(",");
  const names = useLinesNames(nameOf, lookOf, isCoding);
  const runningLine = stillRunningLine(drawn, running);
  // What each line can do on this screen, one object while none of it changes, so a memoized line doesn't redraw.
  const screenOfLines = useMemo<LineContextValue>(
    () => ({
      who: workerName,
      ...names,
      sentStatusOf: (messageId) => (answered.includes(messageId) ? answerIn(talk, messageId) : undefined),
      openMessage: (sent) => onOpen({ kind: "message", from: worker.id, ...sent }),
      openTask: (taskId) => onOpen({ kind: "task", sessionId, taskId }),
      // Retry only the newest turn, and not while one runs: the engine runs a failed request again as a new one.
      ...(running ? {} : { retry: (requestId: string) => calls.retry(sessionId, requestId) }),
      stillRunning: (lineId) => (lineId === runningLine ? backgroundRunning : undefined),
      onViewRunning: onViewTasks,
      readFile: calls.readFile,
      canAnswer: true,
    }),
    // `answered` and `talk` are left out: `talkKey` stands for them, and changes only when how a sent message stands does,
    // where the message log's array is new on every read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [workerName, names, talkKey, onOpen, worker.id, sessionId, running, calls, runningLine, backgroundRunning, onViewTasks],
  );

  const markAt = mark ? lines.findIndex((line) => line.id === mark.firstVerbatimLineId) : -1;
  // What the conversation's tasks wait on you for, each a card where it was asked; one you answered here keeps its line.
  const tasks = useTasks(sessionId).value;
  // Kept with the conversation they were given in: switching teammates shows none of another's.
  const [given, setGiven] = useState<{ session: string; all: Readonly<Record<string, Answered>> }>({ session: sessionId, all: {} });
  const answers = given.session === sessionId ? given.all : NONE_ANSWERED;
  // The first drawn line of each day, and its day's label.
  const days = useMemo(() => dayBreaks(drawn), [drawn]);
  const waiting = useMemo(() => waitingCards(tasks ?? [], answers, lines, markAt), [tasks, answers, lines, markAt]);
  const folded = useMemo(() => foldedResults(lines, tasks, (line, i) => days.has(line.id) || i === markAt), [lines, tasks, days, markAt]);
  const card = (w: Waiting) => (
    <WaitingCard
      key={w.key}
      task={w.task}
      hold={w.hold}
      sessionId={sessionId}
      who={isCoding(workerOf(w.task)) ? "The coding task" : nameOf(workerOf(w.task))}
      answered={answers[w.key]?.line}
      onAnswered={(line) => setGiven((was) => ({ session: sessionId, all: { ...(was.session === sessionId ? was.all : {}), [w.key]: { line, openedAt: w.openedAt, task: w.task } } }))}
      onOpen={() => onOpen({ kind: "task", sessionId, taskId: w.task.id })}
    />
  );
  // A lost feed may be out of date: the bot and the pill both drop to idle, the words stay, dimmed.
  const shown = stale ? "idle" : status.state;
  // A failed coding task leaves the bot idle, but its pill keeps the failure's red, as the sidebar's line does.
  const failed = shown === "idle" && status.tone !== PLAIN;
  return (
    <main aria-label="Conversation" className="flex h-full min-h-0 min-w-0 flex-col">
      <EditTeammateDialog
        open={panel === "edit"}
        onOpenChange={(open) => setPanel(open ? "edit" : undefined)}
        worker={worker}
        look={lookOf(worker.id)}
        choices={{ models: context?.models }}
        defaults={{ model: context?.model }}
      />
      {/* A stopped feed comes back with the page: every conversation's feed reopens on load. */}
      <ConnectionBanner feed={{ state: connection }} onRetry={() => window.location.reload()} />
      {panel === "fire" ? (
        <div
          role="group"
          aria-label={`Fire ${displayName(worker)}?`}
          className="flex items-center gap-3 border-b border-border bg-(--redbg) px-6 py-2 text-sm"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              keepWorker();
            }
          }}
        >
          <span className="min-w-0 flex-1">Fire {displayName(worker)}? It leaves your roster; this conversation stays readable.</span>
          <button type="button" onClick={() => void onFire()} className={cn(HEADER_BUTTON, "border-border-strong text-destructive")}>
            Fire
          </button>
          <button ref={keep} type="button" onClick={keepWorker} className={cn(HEADER_BUTTON, "border-border-strong")}>
            Keep
          </button>
        </div>
      ) : null}
      {/* Its own stacking layer: the notch rises over the conversation only, and a popup or dialog drawn over the conversation covers it. */}
      <div className="relative isolate flex min-h-0 flex-1 flex-col">
        <ConversationNotch
          name={displayName(worker)}
          look={lookOf(worker.id)}
          state={shown}
          status={status}
          failed={failed}
          stale={stale}
          description={worker.description}
          context={context}
          preferredCoder={settingOf(worker, "preferredCoder")}
          delegates={listed.list}
          harnesses={harnesses}
          onRecheck={onRecheck}
          model={namesGateway(model) ? context?.model : model}
          toggleRef={notchToggle}
          pin={pin}
          actions={
            <>
                <button type="button" onClick={() => setPanel("edit")} aria-haspopup="dialog" aria-label="Edit teammate" title="Edit teammate" className={HEADER_BUTTON}>
                  Edit
                </button>
                {worker.standard ? null : (
                  <div
                    className="relative"
                    onKeyDown={(event) => event.key === "Escape" && menu && (event.stopPropagation(), setMenu(false), moreButton.current?.focus())}
                    // A click outside or a Tab away closes it: focus leaving the button and its menu.
                    onBlur={(event) => menu && !event.currentTarget.contains(event.relatedTarget as Node | null) && setMenu(false)}
                  >
                    <button
                      ref={moreButton}
                      type="button"
                      aria-label={`More for ${displayName(worker)}`}
                      aria-haspopup="menu"
                      aria-expanded={menu}
                      onClick={() => setMenu((open) => !open)}
                      className={cn(HEADER_BUTTON, "grid w-8 place-items-center px-0")}
                    >
                      <EllipsisIcon aria-hidden className="size-4" />
                    </button>
                    {menu ? (
                      <div role="menu" className="absolute right-0 bottom-full z-20 mb-1 min-w-40 rounded-lg border border-border bg-card p-1 shadow-(--shadow-card)">
                        <button
                          type="button"
                          role="menuitem"
                          autoFocus
                          onClick={() => {
                            setMenu(false);
                            setPanel("fire");
                          }}
                          className="flex w-full rounded-md px-2.5 py-1.5 text-left text-sm text-danger hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          Fire {displayName(worker)}
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
            </>
          }
        />
      {/* The session names the conversation's board, which a filed task's card reads. */}
      <FlowProvider flowKind={flow} sessionId={sessionId} renderers={workstationRenderers}>
        <LineContext.Provider value={screenOfLines}>
        <PullRequestStatesProvider tasks={tasks}>
        <ReplyButtonsProvider workerId={worker.id} sessionId={sessionId}>
        <ToolCallsOf lines={lines}>
        <Chapters chapters={chapters} scroller={scroller} gap={NOTCH_GAP_ABOVE_LINE} atEnd={feed.atEnd} onPick={feed.show} />
        <div ref={attach} data-scroller className="relative flex-1 overflow-y-auto px-7 pt-16 pb-10">
          <div data-column className="mx-auto flex max-w-(--thread-width) flex-col gap-3.5">
            <LoadEarlier load={view?.loadEarlier} />
            {/* Its first words name who it hands work to, so they wait for that read. */}
            {drawn.length === 0 && (listed.list !== undefined || listed.stale) ? (
              <div className="mt-24 flex flex-col items-center gap-3 text-center text-sm text-muted-foreground">
                <p data-testid="conversation-empty">{emptyLine(worker, delegates)}</p>
                <ul aria-label="Starter lines" className="flex flex-col gap-1.5">
                  {starterLines(worker, delegates).map((line) => (
                    <li key={line}>
                      <button
                        type="button"
                        onClick={() => setSeed({ text: line, at: Date.now() })}
                        className="rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground hover:bg-muted"
                      >
                        {line}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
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
                  {/* A line its renderer draws nothing for takes no room, and a result its task's entry tells isn't drawn. */}
                  {review || folded.has(line.id) ? null : (
                    <div
                      // Each line of yours starts a turn: the space around it is what separates one from the next.
                      className={cn("empty:hidden", line.kind === "user" && "mt-7 mb-3 first:mt-0", i < markAt && "opacity-60")}
                      data-in-window={markAt < 0 || i >= markAt ? "true" : "false"}
                      {...(line.kind === "user" ? feed.mine(line.id) : {})}
                    >
                      <Line line={line} />
                    </div>
                  )}
                </Fragment>,
                ...(review ? [card(review)] : []),
              ];
            }).concat((waiting.before.get(lines.length) ?? []).map(card))}
            {answering ? (
              <div role="status" data-chat-activity className={cn("flex w-fit items-center gap-2 text-xs", step?.needsYou && !stale ? "rounded-lg bg-attention px-3 py-2 text-attention-foreground" : (step?.tone ?? "text-muted-foreground"), stale && STALE_CLASS)}>
                {/* Blue means live: a turn waiting on you gets the highlighter pill and no dots. */}
                {step?.needsYou ? null : <WorkingDots move={step?.move} />}
                {step === undefined ? `${displayName(worker)} is answering…` : `${displayName(worker)} · ${answeringText(step, turnStartedAt(drawn), now)}`}
              </div>
            ) : null}
            {pending.map((m) => (
              <div
                key={m.id}
                data-pending={m.id}
                className="w-fit rounded-md border border-dashed border-attention bg-attention/15 px-3 py-1.5 font-mono text-xs text-foreground"
              >
                ← {nameOf(m.from)} {m.inReplyTo ? "replied" : "sent a message"} · {displayName(worker)} reads it {running ? "after this turn" : "next"}
              </div>
            ))}
          </div>
          <ConversationScrollButton feed={feed} className="size-8" />
        </div>
        </ToolCallsOf>
        </ReplyButtonsProvider>
        </PullRequestStatesProvider>
        </LineContext.Provider>
      </FlowProvider>
      </div>
      <Composer
        sessionId={sessionId}
        workerName={displayName(worker)}
        running={running}
        stopping={stopping}
        stopRefused={stopRefused}
        armed={keys.armed}
        onStop={stop}
        seed={seed}
        prefill={prefill}
        onPrefilled={onPrefilled}
        uploader={calls}
        sessionMenu={sessionMenu}
        codingOff={context?.coding.on === false ? context.coding : undefined}
        onSend={async (text, attachments) => {
          // Your own line takes you to the end, wherever you had scrolled to.
          feed.sent();
          await calls.send(sessionId, text, attachments);
        }}
      />
    </main>
  );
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
 * first line written after it was asked (at the end when none was). An open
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
  const placed = [...open, ...done]
    .map((w) => {
      const at = lines.findIndex((line) => (lineTime(line) ?? 0) > w.openedAt);
      return { ...w, at: at < 0 ? lines.length : at };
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

/** A task, a message between workers, or a task's ending: what stands together in one stack. */
const STACKED: readonly string[] = [FILED_TASK_DATA_TYPE, SENT_MESSAGE_DATA_TYPE, RECEIVED_MESSAGE_DATA_TYPE, TASK_RESULT_DATA_TYPE];

/** Whether `line` leaves a stack of tasks in one piece: it is one of them, the calls that only started them, or draws nothing. */
function staysInStack(line: ItemLine): boolean {
  if (line.kind === "data") return STACKED.includes(line.item.dataType);
  if (line.kind === "steps") return line.items.every((item) => item.type !== "tool_output" || moveOf(item.toolCall.name) === "gather");
  return !drawsLine(line);
}

/**
 * The results the conversation doesn't draw, by line id. A task's own entry
 * says how it ended and opens to its result, so a line in the same stack
 * would say it twice. Once there is something between them you would have read
 * past (a reply, a line of yours, other steps, a `divided` line's divider),
 * the result's line stays, to mark when it came over the answer about it. It
 * stays too when the entry can't say: the board no longer has the task, or it
 * was tried again since, and the entry tells the later attempt.
 */
export function foldedResults(lines: readonly ItemLine[], tasks: readonly CodingBoardTask[] | undefined, divided: (line: ItemLine, index: number) => boolean): ReadonlySet<string> {
  // One line for each task at most: its last result's.
  const folded = new Map<string, string>();
  let stack = new Set<string>();
  lines.forEach((line, i) => {
    if (divided(line, i) || !staysInStack(line)) stack = new Set();
    if (line.kind !== "data") return;
    const { dataType, value, ts } = line.item;
    if (dataType === FILED_TASK_DATA_TYPE) stack.add((value as FiledTaskValue).taskId);
    if (dataType !== TASK_RESULT_DATA_TYPE) return;
    const { taskId } = value as Partial<TaskResultValue>;
    if (taskId === undefined) return;
    folded.delete(taskId);
    const task = tasks?.find((row) => row.id === taskId);
    // Open again only if the board wrote it after this ending; a row from before is one the next read brings up to date.
    const triedAgain = task !== undefined && taskStatus(task) === "running" && (task.updatedAt ?? 0) > (ts ?? 0);
    if (stack.has(taskId) && (tasks === undefined || task !== undefined) && !triedAgain) folded.set(taskId, line.id);
  });
  return new Set(folded.values());
}

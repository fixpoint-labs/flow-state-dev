/**
 * The line under a teammate's name: what it is doing right now, from real
 * state only. First, how many things it needs from you (an approval it asked
 * for and you haven't answered, or a task of its that waits on you), as
 * workforce's inbox view answers it for every session, counted,
 * never what they ask: the conversation's cards say that. Then it is
 * answering in its conversation (a running request), a coding task it
 * started is running (its task, or work it filed, holds a live lease), a coding task of
 * its waits on its pull request, a coding task of its just ended (for
 * two minutes after), or it is idle. Nothing is guessed: with none of those,
 * it is idle.
 */
import { useMemo } from "react";
import { useView, type ItemLine } from "@flow-state-dev/react";
import type { ToolOutputItem } from "@flow-state-dev/core/items";
import { FILED_TASK_DATA_TYPE, RECEIVED_MESSAGE_DATA_TYPE, SENT_MESSAGE_DATA_TYPE, sessionTurnsViewRef, type InboxViewValue, type ListedTurn, type ListedWorkerSession, type SentMessageValue } from "@flow-state-dev/workforce/browser";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { useAppClient, useConversation, useTasks } from "../app";
import { knownToolVerbs, TOOL_VERB_MAP } from "@flow-state-dev/ui/components/tool-grouping.ts";
import { toolBaseName } from "@flow-state-dev/ui/components/tool-naming.ts";
import { stepOf } from "@flow-state-dev/ui/components/conversation-lines.tsx";
import { workItemsNeedYouView } from "@flow-state-dev/work-items/browser";
import { LEAD_WORKER } from "./roster";
import { attemptStartedAt, elapsedText, taskStanding, waitsOnPullRequest, workerOf } from "./task";
import type { BotStatus } from "./looks";
import { useInbox, useWorkerSessions } from "./sessions";
import { taskPresentation } from "./task-presentation";
import { age, useNow } from "./use-watch";
import { moveOf, type WorkingMove } from "./working-move";

/** Everything the line is read from. */
export interface StatusInputs {
  /** Whether a turn runs, and when its last turn ended or started, in ms (0: none yet). */
  activity: { running: boolean; lastActiveAt: number } | undefined;
  /** What waits on you there ({@link needsOf}). */
  needs: readonly Need[];
  /** The conversation's lines. */
  lines: readonly ItemLine[];
  tasks: readonly CodingBoardTask[];
  now: number;
}

/** How long a coding task's ending stays on the line: long enough for a glance; the panel keeps it after. */
export const ENDING_SHOWN_MS = 2 * 60_000;

/** A step waiting on you: plain readable text; the highlighter is drawn as a fill behind the words, never as their colour. */
const NEEDS_OK = "text-text-2";
/** The tone of a line that only reports (replying, idle), not a task's state or something you owe. */
export const PLAIN = "text-muted-foreground";

/** The line, and the class that colours it: an ending task's from `taskPresentation`, else plain. */
export interface Status {
  text: string;
  tone: string;
  /** It asks you to act: an approval, or a task waiting on you. */
  needsYou: boolean;
  /** How its bot shows it: what the status line says, as a state (`lib/looks`). */
  state: BotStatus;
  /** What the answering line's dots do while it lasts; the small dots when absent. */
  move?: WorkingMove;
}

/** One thing that waits on you: its key (one per approval or question, or per hold of a task, for the notifier), what it asks, the session it waits in, and for a task the worker whose session that is. */
export type Need = { key: string; text: string; kind: "approval" | "question" | "task" | "item"; sessionId: string; worker?: string; /** The id of the work item it's about, which waits in no session. */ item?: string };

/**
 * Everything that waits on you, oldest first, each in the session you answer it
 * in: an open approval or question in its own, a task in the one that filed it.
 * The one rule for "needs you", in every session, open on screen or not: the
 * status line, a session's and a teammate's marks, the tab's title and the
 * notifications all read it. A wait in a run with no session is nobody's here.
 */
export function needsOf(inbox: Pick<InboxViewValue, "items" | "tasks"> | undefined): Need[] {
  return (inbox?.items ?? []).flatMap(({ task, holds }): Need[] => {
    // An item's holds are never empty; its oldest is what the task asks first.
    const hold = holds[0]!;
    const text = hold.ask.prompt;
    if (task !== null) {
      const filed = inbox!.tasks.find((each) => each.boardRef === task.board && each.id === task.taskId);
      // `@<worker>`, or the session's own id when it is no worker's.
      const worker = filed?.owner?.startsWith("@") === true ? { worker: filed.owner.slice(1) } : {};
      return filed === undefined ? [] : [{ key: `waiting:${task.taskId}:${hold.id}`, text, kind: "task", sessionId: filed.ownerSessionId, ...worker }];
    }
    const sessionId = hold.detail?.sessionId;
    if (sessionId == null || hold.source.kind !== "suspension") return [];
    const kind = hold.ask.kind === "approval" ? "approval" : "question";
    return [{ key: `${kind}:${hold.source.suspensionId}`, text, kind, sessionId }];
  });
}

/** The work items that wait on you, as needs of the lead's: an item has no teammate of its own, and the lead's conversation is where its card is. */
export const itemNeedsOf = (items: readonly { id: string; why: string; item: string }[]): Need[] => items.map(({ id, why, item }) => ({ key: `item:${id}`, text: why, kind: "item", sessionId: "", worker: LEAD_WORKER, item }));

/** {@link needsOf} and {@link itemNeedsOf}, live; `undefined` until both are read. The same list while their answers hold. */
export function useNeeds(): readonly Need[] | undefined {
  const { client, pollIntervalMs } = useAppClient();
  const inbox = useInbox();
  const { value, failure } = useView(workItemsNeedYouView, {}, { client, pollIntervalMs });
  const items = value ?? (failure === undefined ? undefined : NO_ITEMS);
  return useMemo(() => (inbox === undefined || items === undefined ? undefined : [...needsOf(inbox), ...itemNeedsOf(items)]), [inbox, items]);
}
const NO_ITEMS: readonly never[] = [];

/** When a task ended, as its row reads it; absent while it runs, or when the row says nothing. */
export const endedAt = (t: Pick<CodingBoardTask, "completedAt">): number | undefined => t.completedAt ?? undefined;

/** The coding tasks that ended (done or failed) in the last {@link ENDING_SHOWN_MS}, newest first. */
export function freshEndings(tasks: readonly CodingBoardTask[], now: number, isCoding: (id: string) => boolean): CodingBoardTask[] {
  return tasks
    .flatMap((task) => {
      const at = endedAt(task);
      return (task.status === "done" || task.status === "failed") && isCoding(workerOf(task)) && at !== undefined && now - at < ENDING_SHOWN_MS ? [{ task, at }] : [];
    })
    .sort((a, b) => b.at - a.at)
    .map(({ task }) => task);
}

/**
 * The status line, in plain words, and its tone: "Needs you · 2" (how many
 * things wait on you, never their text, which would only be cut short here),
 * "Replying to you", "Replying to researcher",
 * "Running coding task: X", "Running 3 tasks · X" (X the newest; only while a
 * run holds its lease), "Waiting on its pull request: X", "Coding task
 * finished: X", "Coding task
 * failed: X", or "Idle".
 */
export function statusOf(inputs: StatusInputs, nameOf: (id: string) => string, isCoding: (id: string) => boolean): Status {
  const { activity, lines, tasks, now } = inputs;
  const plain = (text: string, state: BotStatus): Status => ({ text, tone: PLAIN, needsYou: false, state });
  const needs = inputs.needs.length;
  // The bot keeps its own look: the yellow mark is the sidebar's *you* chip, never the avatar.
  if (needs > 0) return { ...plain(`Needs you · ${needs}`, activity?.running ? "running" : "idle"), needsYou: true };
  if (activity?.running) {
    // What it is answering: the last line it was given, yours or another worker's.
    const given = [...lines].reverse().find((line) => line.kind === "user" || (line.kind === "data" && line.item.dataType === RECEIVED_MESSAGE_DATA_TYPE));
    const from = given?.kind === "data" ? (given.item.value as { from?: string })?.from : undefined;
    return plain(from !== undefined ? `Replying to ${nameOf(from)}` : "Replying to you", "running");
  }
  // The newest running task names the line: an old one left running must not hide the one you just started.
  // Running only while something works on it (`taskStanding`: its run, or a run on work it filed): an idle one claims nothing.
  const coding = tasks.filter((t) => taskStanding(t, now) === "running" && isCoding(workerOf(t))).sort((a, b) => (attemptStartedAt(b) ?? 0) - (attemptStartedAt(a) ?? 0));
  if (coding.length === 1) return plain(`Running coding task: ${coding[0]!.title}`, "running");
  if (coding.length > 1) return plain(`Running ${coding.length} tasks · ${coding[0]!.title}`, "running");
  const merging = tasks.find((t) => waitsOnPullRequest(t) && isCoding(workerOf(t)));
  if (merging) return plain(`Waiting on its pull request: ${merging.title}`, "queued");
  const ended = freshEndings(tasks, now, isCoding)[0];
  if (ended) {
    const state = taskPresentation(ended);
    // A failed task leaves the bot idle (no done smile); the words and their red tone say it failed.
    return { text: `Coding task ${ended.status === "failed" ? state.word : "finished"}: ${ended.title}`, tone: state.tone, needsYou: false, state: ended.status === "failed" ? "idle" : "done" };
  }
  if (activity === undefined) return plain("", "idle");
  return plain(activity.lastActiveAt > 0 ? `Idle · ${age(activity.lastActiveAt, now)}` : "Idle", "idle");
}

/** The longest name a step's target shows; a longer one is cut short. */
const TARGET_MAX = 32;

/**
 * Whom a tool's call acts on, for the tools that name a worker: the field
 * holding its id and the word before its name ("for Cursor").
 */
const TARGETS: Record<string, { field: string; word: string }> = {
  createTask: { field: "assignee", word: "for" },
  tell: { field: "to", word: "to" },
  consultSessionHistory: { field: "of", word: "with" },
};

/**
 * " for Cursor": whom a call acts on, as the roster names it, cut to
 * {@link TARGET_MAX}. Only a worker id the roster knows shows, and only as its
 * roster name: the id is read as a key, never shown, so whatever else a call's
 * arguments carry never reaches the line. Empty for any other value.
 */
function targetOf(tool: string, fields: unknown, nameOf: ((id: string) => string | undefined) | undefined): string {
  const target = TARGETS[toolBaseName(tool)];
  const id = target === undefined || fields === null || typeof fields !== "object" ? undefined : (fields as Record<string, unknown>)[target.field];
  const name = typeof id === "string" ? nameOf?.(id) : undefined;
  if (name === undefined) return "";
  return ` ${target!.word} ${name.length > TARGET_MAX ? `${name.slice(0, TARGET_MAX - 1)}…` : name}`;
}

/** A call's arguments, as an object; empty when they don't parse. */
function argsOf(call: ToolOutputItem): unknown {
  try {
    return JSON.parse(call.toolCall.arguments);
  } catch {
    return {};
  }
}

const doing = (text: string, move: WorkingMove = "dots"): Status => ({ text, tone: PLAIN, needsYou: false, state: "running", move });
const WAITING_ON_YOU: Status = { text: "waiting on you", tone: NEEDS_OK, needsYou: true, state: "needs" };
const THINKING = doing("thinking");
/** Between steps: the one just done, and the model choosing what comes next. */
const decidingAfter = (done: string) => doing(`${done}, deciding next`);
/** After a step that failed: picking what to try instead. */
const FAILED_STEP = doing("a step failed, deciding next", "bounce");

/**
 * What a turn's tail says it is doing, from its lines: a steps line's call
 * under way or the one it last finished, or a line a call wrote itself (a
 * filed task, a sent message). `THINKING` for any other tail: its input, the
 * model's reasoning, or a turn that already ended.
 */
function tailStep(last: ItemLine, nameOf: ((id: string) => string | undefined) | undefined): Status {
  if (last.kind === "suspension") return last.resolution === undefined ? WAITING_ON_YOU : THINKING;
  if (last.kind === "data" && last.item.dataType === FILED_TASK_DATA_TYPE) {
    return decidingAfter(`${TOOL_VERB_MAP.createTask!.singular}${targetOf("createTask", last.item.value, nameOf)}`);
  }
  if (last.kind === "data" && last.item.dataType === SENT_MESSAGE_DATA_TYPE) {
    const value = last.item.value as Partial<SentMessageValue>;
    if (value.refused !== undefined) return FAILED_STEP;
    const target = targetOf("tell", value, nameOf);
    // A send that waits on its answer in this turn is still under way.
    const waits = value.wait?.status === "waiting" || value.wait?.status === "running";
    return waits ? doing(`${TOOL_VERB_MAP.tell!.present}${target}`, moveOf("tell")) : decidingAfter(`${TOOL_VERB_MAP.tell!.singular}${target}`);
  }
  // A turn that is over describes nothing now: a call still marked running there never finished.
  if (last.kind !== "steps" || last.ended === true) return THINKING;
  const calls = last.items.filter((item): item is ToolOutputItem => item.type === "tool_output");
  for (let i = calls.length - 1; i >= 0; i--) {
    const step = stepOf(calls[i]!, false);
    if (step.state === "waiting") return WAITING_ON_YOU;
    if (step.state === "running") return doing(`${knownToolVerbs(step.tool)?.present ?? "using a tool"}${targetOf(step.tool, argsOf(calls[i]!), nameOf)}`, moveOf(step.tool));
  }
  const done = calls.at(-1);
  if (done === undefined) return THINKING;
  const step = stepOf(done, false);
  if (step.state === "error") return FAILED_STEP;
  return decidingAfter(`${knownToolVerbs(step.tool)?.singular ?? "used a tool"}${targetOf(step.tool, argsOf(done), nameOf)}`);
}

/**
 * How far an answer has got, for the line under the conversation while it
 * answers: "thinking" before its turn's first step, the step under way in the
 * registry's words with whom it acts on ("starting a task for Cursor"), the
 * step it last finished while it picks the next ("read a file, deciding
 * next"), or "waiting on you" for a call parked on your approval or answer.
 * `undefined` once its answer is on screen. The header's line
 * ({@link statusOf}) says whom it answers; this says what it is doing for them.
 *
 * Only the registry's phrases and the roster's names are shown: an unknown
 * tool name may itself carry a payload, so it reads "using a tool", and a
 * target shows only as the roster's name for a worker id it knows
 * (`nameOf` answers `undefined` for any other).
 */
export function answeringStep(lines: readonly ItemLine[], nameOf?: (id: string) => string | undefined): Status | undefined {
  // Only the tail can describe current work. Never revive a tool from an earlier turn.
  const last = lines[lines.length - 1];
  if (last === undefined) return THINKING;
  if (last.kind === "assistant") return undefined;
  return tailStep(last, nameOf);
}

/** Every item a line was read from. */
const itemsOfLine = (line: ItemLine): readonly { ts: number }[] => (line.kind === "steps" ? line.items : "item" in line ? [line.item] : []);

/**
 * When the turn at the tail started, in ms: its first item's time, the
 * server's stamp. `undefined` with no lines, or none stamped.
 */
export function turnStartedAt(lines: readonly ItemLine[]): number | undefined {
  const turn = lines.at(-1)?.requestId;
  const times = lines.filter((line) => line.requestId === turn).flatMap((line) => itemsOfLine(line).map((item) => item.ts)).filter((ts) => ts > 0);
  return times.length === 0 ? undefined : Math.min(...times);
}

/**
 * The answering line's words after the name: what it does, then how long its
 * turn has run ("thinking · 8s", task cards' `elapsedText`). No clock while it
 * waits on you, or with no start to count from.
 */
export function answeringText(step: Status, startedAt: number | undefined, now: number): string {
  return step.needsYou || startedAt === undefined ? step.text : `${step.text} · ${elapsedText(now - startedAt)}`;
}

/**
 * Whether a worker is busy in session `sessionId`, from workforce's views: a turn running there
 * (the worker sessions view), and when its last turn
 * ended (completed, failed or aborted), else started (the session turns view, whose turns leave the board's
 * passes out). Never the session's `updatedAt`, which a board pass moves.
 * Idle in a session not listed yet; `undefined` until the reads land.
 */
export function activityOf(sessions: readonly ListedWorkerSession[] | undefined, sessionId: string | undefined, turns: readonly ListedTurn[] | undefined): StatusInputs["activity"] {
  if (sessions === undefined) return undefined;
  const conversation = sessions.find((s) => s.id === sessionId);
  if (conversation === undefined) return { running: false, lastActiveAt: 0 };
  if (turns === undefined) return undefined;
  const last = turns.at(-1);
  return { running: conversation.running, lastActiveAt: last === undefined ? 0 : (last.endedAt ?? last.startedAt) };
}

/** {@link activityOf}, live, for `worker` in `sessionId`. */
export function useActivity(worker: string, sessionId: string | undefined): StatusInputs["activity"] {
  const { client, pollIntervalMs } = useAppClient();
  const sessions = useWorkerSessions(worker);
  const listed = sessions?.some((s) => s.id === sessionId) === true;
  const turns = useView(sessionTurnsViewRef(), { sessionId: sessionId ?? "" }, { client, pollIntervalMs, enabled: listed }).value;
  return activityOf(sessions, sessionId, turns);
}

/** What a teammate is doing in session `sessionId`, live, as its status line, with its tone and whether it asks you to act. Its age holds while `stale`. */
export function useStatus(worker: string, sessionId: string | undefined, nameOf: (id: string) => string, isCoding: (id: string) => boolean, stale = false): Status {
  const now = useNow(undefined, !stale);
  const activity = useActivity(worker, sessionId);
  const needs = (useNeeds() ?? []).filter((need) => need.sessionId === sessionId);
  const view = useConversation(sessionId)?.view;
  const tasks = useTasks(sessionId).value ?? [];
  return statusOf({ activity, needs, lines: view?.lines ?? [], tasks, now }, nameOf, isCoding);
}

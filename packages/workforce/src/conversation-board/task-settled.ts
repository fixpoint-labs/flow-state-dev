// FIX-2078; FIX-1794 S7, FIX-2078; FIX-2345; FIX-2083; FIX-2122; FIX-2115; FIX-1872 BR-9 as amended, FIX-2266; FIX-2080; FIX-2159; BR-27.
/**
 * How a conversation hears a task it filed end: the
 * internal entries its notices arrive on.
 *
 * - **`onTaskSettled`** is orchestration's entry (`taskSettledEntry`), which
 *   admits a notice only while its row still owes it and acknowledges it once
 *   this handling has run. Workforce supplies the handling: deduped by task,
 *   attempt and ending, then what it does, read off the ending's record: a
 *   retry runs the board's pass, so the next attempt starts, and so does a
 *   waited-on row's ending, which resumes its parked filer; any other ending
 *   lands as a line under the delegate's name and, when the flow declares
 *   `onTaskSettled`, wakes that turn to read it and decide. The turn reads the ending as a `getTask` call and its result
 *   for the task, the row in full, never as a user's message (`./task-ending-read`). Before this handling runs,
 *   orchestration's entry raises `orchestration.taskSettled`, which Workforce
 *   fills with a final failure's report and a failed task's subscriptions
 *   ending; a fill that fails leaves the notice owed. A notice an older version
 *   stored for a retry, or for a waited-on row, runs the board's pass, which
 *   starts the attempt or resumes the turn.
 * - **A task whose result goes to the conversation** (`resultTo:
 *   "conversation"`, a routed task among them): its answer wakes no
 *   turn, and lands as a line under the delegate's name. A conversation that
 *   routes messages hands its completion to its own handling instead
 *   ({@link TaskSettledOptions.onRouted}: the line, and the rounds it feeds),
 *   and a routed round's failure or cancel too, and acknowledges the notice
 *   only once that has run, so a failure there leaves the answer owed. A
 *   failure or cancel of one with no routed brief (a routed task's follow-up) is in no round: it is heard as any task's the conversation
 *   filed, by the one decision above. A routed failure whose brief names
 *   the judgment turn's filing call ({@link filedByTurn}) is said after the
 *   routing's handling too, under the same decision. A policy's
 *   routed failure is said after it as one line, naming the delegate and the
 *   error, and wakes no turn.
 *
 * An ending frees its session, so each notice also runs the board's
 * pass when a row is startable: the pass, not this entry, starts it.
 *
 * A user's running turn may take a notice itself after it answers
 * (`./take-finished`): it runs this same handling
 * ({@link settleTakenNotice}) in its own request and says the line there, and
 * the copy queued here then finds the notice cleared.
 *
 * A notice that arrives while the conversation is replying waits for the
 * reply to end, then runs: the engine's `defer` patience. At most 32
 * notices wait on a conversation in a process; the engine refuses the next,
 * which stays owed on its row for the conversation's pass, once past due.
 *
 * Refused when the conversation's worker was fired: the flow loads the
 * session's worker before any entry runs. The task's ending stands, and the
 * refused turn settles the notice undeliverable ("its worker was fired") and
 * lets the conversation's wake go (`./refused-session`).
 */
import { handler, sequencer } from "@flow-state-dev/core";
import { withOutcome } from "@flow-state-dev/core/helpers";
import { taskSettledEntry as orchestrationTaskSettledEntry } from "@flow-state-dev/orchestration";
import {
  isTerminalStatus,
  noticeMetadata,
  noticeText,
  type Task,
  type TaskCollectionRef,
  type TaskNotice
} from "@flow-state-dev/orchestration/tasks";
import {
  clearNotice,
  keepsFilerOpen,
  noticeKey,
} from "@flow-state-dev/orchestration/internal";
import type { BlockContext, BlockDefinition, ConcurrencyConfig, ConcurrencyKey } from "@flow-state-dev/core/types";
import { z } from "zod";
import { filedByTurn, routedBriefOf, routedBriefSchema } from "../coordinator/routed-brief";
import { noteWokenBySteps, triggerPass, wakeIfStartable } from "./board";
import { verifiedWorkerOf } from "../workers/verified-worker";
import { deleteChain, taskChainOf, taskChainResources } from "./chain";
import { filingSessionIdOf } from "./filing-session";
import { CONVERSATION_LEDGER_ID, conversationLedgerAt } from "./ledger";
import { noteTaskAnswer } from "@flow-state-dev/orchestration/task-board";
import { admitOwnTask, markAdmittedTask } from "./task-admission";
import { noteTaskEndingRead, taskEndingReadsStateSchema } from "./task-ending-read";
import { messageTurnStateSchema } from "../messages/hop";
import { answerTextOf, delegateAnswerMetadata } from "./delegate-answer";
import { ENDING_FOR_THE_MODEL, resultLineOf, writeResultLine } from "./result-line";
import type { TaskResultValue } from "../messages/line-values";

/** A notice, as the entries take it. */
export const taskNoticeSchema = z
  .object({
    boardId: z.string().min(1),
    taskId: z.string().min(1),
    attempt: z.number().int().nonnegative(),
    ending: z.enum(["completed", "errored", "retried", "cancelled"]),
    output: z.unknown().optional(),
    error: z.string().optional(),
    waitedOn: z.literal(true).optional(),
    cancelled: z.array(z.string()).optional()
  })
  .strict();

/** Server-written session state: the notices this conversation has acted on, by dedupe key, newest last. */
const TASK_NOTICES_STATE = "taskNotices";

/** The most dedupe keys a conversation keeps. A notice older than these is no longer owed on its row. */
const MAX_NOTICE_KEYS = 500;

/** The session-state fields a flow that keeps a conversation's board declares, server-owned. */
export const conversationBoardStateShape = {
  [TASK_NOTICES_STATE]: z.array(z.string()).default([])
} as const;

export const conversationBoardStateSchema = z.object(conversationBoardStateShape);

type NoticeContext = BlockContext<Record<string, unknown>, z.infer<typeof conversationBoardStateSchema>>;

/** {@link conversationBoardStateShape}'s fields, for the flow's `session.serverOwned`: only the board writes them. */
export const CONVERSATION_BOARD_SERVER_OWNED: readonly string[] = [TASK_NOTICES_STATE];

const settledSchema = z.object({
  act: z.enum(["none", "run-board", "wake-turn", "line"]),
  text: z.string().optional(),
  worker: z.string().optional(),
  /** What the line's item carries: the notice (`noticeMetadata`), or a delegate's answer's marker. */
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** On a routed ending: what the conversation's routing is handed. */
  routed: z.unknown().optional(),
  /** On a routed ending: the notice, acknowledged once the routing's handling has run. `act` is what is said after that. */
  notice: taskNoticeSchema.optional(),
  // FIX-2848 D1.
  /** The ending's line for an app to draw (`workforce:result`), said with `text`. */
  result: z.record(z.string(), z.unknown()).optional()
});

type Settled = z.infer<typeof settledSchema>;

/** What the entries are built from. */
export interface TaskSettledOptions {
  /**
   * The flow's `onTaskSettled` turn, woken with the notice's line as its
   * message. The built-in turn reads the ending as a `getTask` read in the
   * line's place (`withTaskEndingReads`); a turn of your own gets the line.
   * Absent, an ending lands as a line only.
   */
  readonly turn?: BlockDefinition<any, any>;
  /**
   * Whether a filed task's ending in the running session wakes `turn`; `false` lands it as a line. Absent, every
   * ending does. A worker's own steps are not asked: the last one ending wakes `turn` either way.
   */
  readonly wakes?: (ctx: BlockContext) => boolean;
  // FIX-2083; FIX-2122; FIX-2115.
  /**
   * A conversation-result task's completion, and a routed round's failure or
   * cancel, acted on once like any notice, and handed here instead of a line
   * ({@link RoutedEnding}): a coordinator's routing lands the answer and feeds
   * its rounds. A failure or cancel of a row with no routed brief
   * (a routed task's follow-up) is in no round, and is never handed
   * here: it is heard as any task's the conversation filed. A failure of a
   * task the coordinator's own turn filed ({@link filedByTurn}) is handed here
   * too, and then also lands as a line and wakes that turn.
   */
  readonly onRouted?: BlockDefinition<any, any>;
  // FIX-2538.
  /**
   * The request state a turn this task's ending wakes starts with, read off
   * the settled task (its server-written metadata), or `undefined` for none:
   * written before any turn runs, so the turn's tools read it as they would
   * on the turn that filed the task.
   */
  readonly turnStateOf?: (task: Task) => Record<string, unknown> | undefined;
}

/** What a conversation-result task's ending hands {@link TaskSettledOptions.onRouted}. */
export const routedEndingSchema = z.object({
  taskId: z.string(),
  ending: z.enum(["completed", "errored", "cancelled"]),
  /** The row's output: the delegate's answer, on a completed row. */
  output: z.unknown().optional(),
  /** The delegate it went to. */
  assignee: z.string().optional(),
  /** The row's server-written brief, when it was routed: its message and round. */
  brief: routedBriefSchema.optional()
});

export type RoutedEnding = z.infer<typeof routedEndingSchema>;

/**
 * Not `"session"`. Delegate answers are `queue` on that key, and a queued
 * request gives up after 30 seconds. NUL bytes stay off any session id.
 */
const replyLine: ConcurrencyKey = (ctx) =>
  ctx.sessionId === undefined ? undefined : `${ctx.tenantId ?? ""}\u0000reply\u0000${ctx.sessionId}`;

/** Set on each entry that runs the conversation's turn: a task's notice waits for it, within the bound above. */
export const REPLY_CONCURRENCY = { policy: "hold", key: replyLine } as const satisfies ConcurrencyConfig;

/** Set on each entry that waits for the conversation's turn: a task's notice, and a worker's message. */
export const AFTER_REPLY_CONCURRENCY = { policy: "defer", key: replyLine } as const satisfies ConcurrencyConfig;

/** The board's pass, keyed on its session alone: no other entry holds this key. */
const passLine: ConcurrencyKey = (ctx) =>
  ctx.sessionId === undefined ? undefined : `${ctx.tenantId ?? ""}\u0000pass\u0000${ctx.sessionId}`;

// FIX-2078.
/**
 * Set on the board's run entry: one pass at a time per session. A
 * second waits until the running one ends, then runs as a request of its own,
 * which reads what was written meanwhile: a pass reads its board once per
 * request, so a running pass can't see a retry or an ending another request
 * writes, and a second refused outright would leave that start to the wake.
 */
export const PASS_CONCURRENCY = { policy: "defer", key: passLine } as const satisfies ConcurrencyConfig;

/**
 * Write a notice's dedupe key: `true` the first time. Atomic, so of two
 * requests handling one notice at once only the first says it.
 */
export function noteSeen(ctx: NoticeContext, key: string) {
  return withOutcome(
    ctx.session.atomicState,
    (state) => {
      const seen = state[TASK_NOTICES_STATE];
      if (seen.includes(key)) return { state: {}, result: false };
      return { state: { [TASK_NOTICES_STATE]: [...seen, key].slice(-MAX_NOTICE_KEYS) }, result: true };
    }
  );
}

// FIX-1802 S5.
/**
 * What every notice does first: free the session it ran in, and end the
 * chain count of a top task that ended.
 */
async function onEnding(ctx: BlockContext, notice: TaskNotice): Promise<void> {
  const ref = await conversationLedgerAt(ctx);
  if (ref === undefined) return;
  if (notice.ending !== "retried") await wakeIfStartable(ctx, ref);
  if (notice.ending !== "retried" && taskChainOf(ctx) === undefined) {
    const ended = ref.get(notice.taskId);
    if (ended !== undefined && isTerminalStatus(ended.status)) {
      await deleteChain(ctx, { partition: await filingSessionIdOf(ctx.session), taskId: notice.taskId });
    }
  }
}

/**
 * The part of a notice's handling every taker of it runs, before what it
 * says: free its session and end its chain count. What Workforce does beside
 * (a final failure's report, a failed task's subscriptions) is filled on
 * `orchestration.taskSettled`, which every taker raises before this runs.
 */
async function beforeAcknowledge(ctx: BlockContext, notice: TaskNotice): Promise<void> {
  await onEnding(ctx, notice);
}

/**
 * Dedupe a notice and acknowledge it (clear its marker): `true` the first
 * time this conversation acts on it. The point of no return is the dedupe
 * write: a copy that takes the notice over after it finds the key seen and
 * says nothing (at most once).
 */
async function acknowledgeOnce(ctx: NoticeContext, ref: TaskCollectionRef, row: Task, notice: TaskNotice): Promise<boolean> {
  const first = await noteSeen(ctx, noticeKey(notice));
  await ref.patchMetadata(row.id, clearNotice(notice));
  return first === true;
}

// FIX-2159.
/**
 * A notice a user's running turn took itself, handled as
 * `onTaskSettled` handles one: the same steps, in the same order, so the
 * ending is heard once whichever request took it. Only what is said
 * differs: the caller says the line in its own request rather than waking a
 * turn. `true` when this is the first time the conversation acts on it, so
 * the line is the caller's to say. The caller raises `orchestration.taskSettled`
 * first, as the entry does; when a fill fails there, the notice stays taken by
 * the running request, and the queued copy takes it over once that request ends.
 */
export async function settleTakenNotice(ctx: NoticeContext, ref: TaskCollectionRef, row: Task, notice: TaskNotice): Promise<boolean> {
  await beforeAcknowledge(ctx, notice);
  return acknowledgeOnce(ctx, ref, row, notice);
}

// FIX-2077.
/**
 * The turn a notice wakes. In a task session whose task waits on its pieces,
 * its answer is noted as the task's result for the check at the request's end;
 * anywhere else the note is nothing.
 */
function wokenTurnOf(turn: BlockDefinition<any, any>) {
  return sequencer({ name: "conversation-woken-turn", inputSchema: z.object({ message: z.string() }) })
    .step(turn)
    .tap(noteTaskAnswer);
}

/** An ending, as a line in the conversation, under the delegate's name. */
const line = handler({
  name: "conversation-task-line",
  inputSchema: settledSchema,
  outputSchema: z.object({}),
  execute: (settled: Settled, ctx) => {
    ctx.emit.message(settled.text ?? "", {
      ...(settled.worker !== undefined ? { agentName: settled.worker } : {}),
      ...(settled.metadata !== undefined ? { metadata: settled.metadata } : {}),
      // An ending an app draws as its result line is said to the model only.
      ...(settled.result !== undefined ? { itemVisibility: ENDING_FOR_THE_MODEL } : {})
    });
    if (settled.result !== undefined) writeResultLine(ctx, settled.result as TaskResultValue);
    return {};
  }
});

/** The `result` a settled line carries, when its ending is one an app draws as a result. */
function resultField(notice: TaskNotice, task: Task, said: string): { result?: Record<string, unknown> } {
  const result = resultLineOf(notice, task, said);
  return result === undefined ? {} : { result };
}

// FIX-3302 D2.
/**
 * What a worker's own step's ending does in a conversation with no parent
 * task to wake: the last of its open steps wakes the turn to answer with
 * them; any other lands as a line the
 * woken turn reads. The last is the last whose notice is handled, so one
 * filing round wakes the turn once. `undefined` for any other row: a delegate's task, or a
 * step under a task, whose children hold wakes that task.
 */
function ownStepEnding(ctx: BlockContext, ref: TaskCollectionRef, task: Task, notice: TaskNotice): "wake-turn" | "line" | undefined {
  const self = verifiedWorkerOf(ctx.session);
  if (self === undefined || task.assignee !== self || notice.ending === "retried" || !isTerminalStatus(task.status)) return undefined;
  if (task.parent !== undefined && ref.get(task.parent) !== undefined) return undefined;
  // The session's own board, already read: no other board is listed. A step that ended but whose
  // notice this conversation hasn't handled yet counts as open, so of steps that end together
  // only the last notice handled wakes the turn: the notices run one at a time.
  const open = ref
    .list({ assignee: self })
    .some((other) => other.id !== task.id && keepsFilerOpen(other) && (other.parent === undefined || ref.get(other.parent) === undefined));
  return open ? "line" : "wake-turn";
}

/** Run the board's pass in this conversation: one at a time, never inline. */
const runPass = handler({
  name: "conversation-task-run-pass",
  inputSchema: z.unknown(),
  outputSchema: z.object({}),
  execute: async (_input, ctx) => {
    await triggerPass(ctx);
    return {};
  }
});

/**
 * A conversation-result task's answer as it lands: the delegate's reply
 * itself, marked as its answer, or the ending in words, marked as the notice.
 */
function resultLine(
  notice: TaskNotice,
  row: { goal: string; title?: string; assignee?: string }
): { text: string; metadata: Record<string, unknown> } {
  const answer = notice.ending === "completed" ? answerTextOf(notice.output) : undefined;
  if (answer !== undefined && row.assignee !== undefined) {
    return { text: answer, metadata: delegateAnswerMetadata({ worker: row.assignee, taskId: notice.taskId }) };
  }
  return { text: answer ?? noticeText(notice, row), metadata: noticeMetadata(notice, row) };
}

/**
 * Build the `onTaskSettled` internal entry: orchestration's entry, with the
 * conversation's handling. It defers on the reply line, so the writer's send
 * and the pass's resend wait the same way; two copies of one notice are acted
 * on once by the dedupe, a versioned write.
 */
export function taskSettledEntry(options: TaskSettledOptions) {
  /** What an ending the flow should hear does: wake its `onTaskSettled` turn, or land as a line where it declares none. */
  const heard = (ctx: BlockContext): "wake-turn" | "line" => (options.turn === undefined || options.wakes?.(ctx) === false ? "line" : "wake-turn");
  // FIX-2083; FIX-2115; FIX-1872 BR-9 as amended, FIX-2266.
  /**
   * A conversation-result task's ending. With a routing layer, a
   * completion goes to it, and a routed round's failure or cancel too, and the
   * notice is acknowledged after; `act` is what is said then. A failure of a
   * task the coordinator's own turn filed ({@link filedByTurn}) is said, and
   * wakes the flow's `onTaskSettled` turn, as any task the turn filed does, so it can file the work again. A cancel of one is
   * not: whoever cancelled it knows, as the cancel rule has it. A
   * policy's failure is said after its routing, as one line under the
   * delegate's name with its error, and wakes no turn; its cancel says
   * nothing. Anything else, and any
   * ending with no routing layer, lands as a line now.
   */
  const settleConversationResult = async (ctx: NoticeContext, ref: TaskCollectionRef, row: Task, notice: TaskNotice): Promise<Settled> => {
    const key = noticeKey(notice);
    // Acted on already, by a run that stopped before clearing the marker.
    if (ctx.session.state[TASK_NOTICES_STATE].includes(key)) {
      await ref.patchMetadata(row.id, clearNotice(notice));
      return { act: "none" };
    }
    const brief = routedBriefOf(row);
    // A row with no routed brief (a routed task's follow-up, FIX-2122) is in
    // no round: its answer goes to the routing, which lands it, and its failure
    // or cancel is heard as any task's the conversation filed is: a line, and
    // the flow's `onTaskSettled` turn when it declares one.
    const unrouted = brief === undefined && (notice.ending === "errored" || notice.ending === "cancelled");
    const routes = notice.ending === "completed" || (brief !== undefined && (notice.ending === "errored" || notice.ending === "cancelled"));
    if (options.onRouted !== undefined && routes) {
      const routed: RoutedEnding = {
        taskId: row.id,
        ending: notice.ending,
        ...(notice.output !== undefined ? { output: notice.output } : {}),
        ...(row.assignee !== undefined ? { assignee: row.assignee } : {}),
        ...(brief !== undefined ? { brief } : {})
      };
      if (notice.ending === "errored" && brief !== undefined) {
        const byTurn = filedByTurn(brief);
        const act = byTurn ? heard(ctx) : "line";
        // noticeText quotes the task. A policy's task is the user's message.
        const text = byTurn ? noticeText(notice, row) : `${row.assignee ?? "The delegate"} couldn't answer: ${notice.error ?? "no error was recorded"}`;
        return {
          act,
          routed,
          notice: notice as Settled["notice"],
          text,
          metadata: noticeMetadata(notice, row),
          ...resultField(notice, row, text),
          ...(row.assignee !== undefined ? { worker: row.assignee } : {})
        };
      }
      // `none` still carries `notice`: the routing runs, and nothing is said after it.
      return { act: "none", routed, notice: notice as Settled["notice"] };
    }
    const first = await noteSeen(ctx, key);
    await ref.patchMetadata(row.id, clearNotice(notice));
    if (first !== true) return { act: "none" };
    const act = unrouted ? heard(ctx) : "line";
    const said = resultLine(notice, row);
    return { act, ...said, ...resultField(notice, row, said.text), ...(row.assignee !== undefined ? { worker: row.assignee } : {}) };
  };

  const settle = handler({
    name: "conversation-task-settled",
    inputSchema: taskNoticeSchema,
    outputSchema: settledSchema,
    sessionStateSchema: conversationBoardStateSchema,
    requestStateSchema: taskEndingReadsStateSchema.merge(messageTurnStateSchema),
    resources: taskChainResources,
    execute: async (notice: TaskNotice, ctx): Promise<Settled> => {
      if (notice.boardId !== CONVERSATION_LEDGER_ID) return { act: "none" };
      const ref = await conversationLedgerAt(ctx);
      // A durable board reads a finished task by id.
      await ref?.load?.([notice.taskId]);
      const row = ref?.get(notice.taskId);
      if (ref === undefined || row === undefined) return { act: "none" };
      // Before any path that may wake a turn: the task says how that turn runs.
      const turnState = options.turnStateOf?.(row);
      if (turnState !== undefined) await ctx.request.atomicState(() => turnState);
      await beforeAcknowledge(ctx, notice);
      if (row.resultTo === "conversation" && notice.ending !== "retried" && notice.waitedOn !== true) {
        return settleConversationResult(ctx, ref, row, notice);
      }
      // Acknowledged here, once reported and deduped, before what it wakes: the
      // check at this request's end reads a piece whose notice is still owed as
      // holding its task (FIX-2077).
      const first = await acknowledgeOnce(ctx, ref, row, notice);
      // A waited-on row's turn, or a retry's next attempt: the pass's, which
      // resumes it or starts it. Every copy runs it; the pass is one at a time.
      if (notice.ending === "retried" || notice.waitedOn === true) return { act: "run-board" };
      if (!first) return { act: "none" };
      // Whether a step is under a task on this board reads its parent, which may have finished.
      const parents = [row, ...ref.list()].flatMap((task) => (task.parent !== undefined ? [task.parent] : []));
      await ref.load?.([...new Set(parents)]);
      const ownStep = ownStepEnding(ctx, ref, row, notice);
      // A worker's own step answers to the turn that filed it, whatever `wakes` says of the
      // conversation's filed tasks: the last one wakes the turn the flow hears its endings on; with none, it is a line.
      const decision = { act: ownStep === undefined ? heard(ctx) : ownStep === "wake-turn" && options.turn !== undefined ? ownStep : "line" };
      if (decision.act === "wake-turn" && ownStep === "wake-turn") await noteWokenBySteps(ctx);
      const text = noticeText(notice, row);
      // The turn reads the ending as its getTask read, in the line's place (FIX-2345).
      if (decision.act === "wake-turn") await noteTaskEndingRead(ctx, ref, row, notice, text);
      return {
        act: decision.act,
        text,
        metadata: noticeMetadata(notice, row),
        ...resultField(notice, row, text),
        ...(row.assignee !== undefined ? { worker: row.assignee } : {})
      };
    }
  });

  /** The routing's handling of a conversation-result task's ending ran: acknowledge its notice. */
  const acknowledge = handler({
    name: "conversation-routed-acknowledged",
    inputSchema: settledSchema,
    outputSchema: z.object({}),
    sessionStateSchema: conversationBoardStateSchema,
    execute: async (settled: Settled, ctx) => {
      const notice = settled.notice as TaskNotice;
      const ref = await conversationLedgerAt(ctx);
      await noteSeen(ctx, noticeKey(notice));
      await ref?.patchMetadata(notice.taskId, clearNotice(notice));
      return {};
    }
  });

  let handling = sequencer({ name: "conversation-on-task-settled", inputSchema: taskNoticeSchema })
    // In a task session whose task waits (its pieces, FIX-2077): this request
    // runs for the task, and the task is checked at its end, after any turn
    // this notice wakes, with that turn's answer. First, before any await.
    .tap(admitOwnTask("conversation-task-settled-admission", true))
    // In a task session, the line and the woken turn's reply are the waiting task's.
    .tap(markAdmittedTask("conversation-task-settled-mark-task"))
    .step(settle)
    .tapIf((settled: Settled) => settled.act === "run-board", runPass);
  if (options.onRouted !== undefined) {
    const routedEnding = (settled: Settled) => settled.notice !== undefined;
    handling = handling
      .tapIf(routedEnding, (settled: Settled) => settled.routed as RoutedEnding, options.onRouted)
      .tapIf(routedEnding, acknowledge);
  }
  // Said after a routed acknowledgement, as a filed task's ending is said after
  // its own: a stop between them loses the line, never says it twice.
  handling = handling.tapIf((settled: Settled) => settled.act === "line" || settled.act === "wake-turn", line);
  if (options.turn !== undefined) {
    handling = handling.tapIf(
      (settled: Settled) => settled.act === "wake-turn",
      (settled: Settled) => ({ message: settled.text ?? "" }),
      wokenTurnOf(options.turn)
    );
  }

  return orchestrationTaskSettledEntry({
    block: handling,
    concurrency: AFTER_REPLY_CONCURRENCY
  });
}

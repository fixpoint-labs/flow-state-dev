// FIX-1989, FIX-2238; FIX-2240; FIX-2318; FIX-2578; FIX-2538; FIX-3299; FIX-3300.
/**
 * How a worker hears a message: the `onMessageReceived`
 * internal entry, on every worker flow. The hire refuses a worker flow
 * without it ({@link messageReceivedProblem}).
 *
 * The payload names a message id and nothing else: the row in the user's
 * message log is read here, so the sender, the text and the budget are what
 * the sending turn's server code wrote. The entry takes the message on its
 * row before anything lands (`delivery.ts`), so a copy sent again,
 * at any distance, wakes the recipient once, and a copy that finds the taker
 * ended without delivering takes over. Then the message lands as two items: a line the model reads
 * in its history, and a client-only `workforce:received` data record carrying
 * the sender, the id and the message it answers, for an app to draw, and the
 * row is marked `delivered`. The
 * session's hop count and chain become the message's, and the flow's turn,
 * when it has one, runs with {@link MessageReceived} as its input. A worker in
 * the middle of a turn hears it after that turn, as a task's notice does: the
 * entry waits on the reply line.
 *
 * Nothing is relayed and nothing is owed: a woken worker that wants to
 * answer tells back with `tell` and `inReplyTo`, which wakes the sender. In a
 * worker's session on a message board, the turn's final text is its answer
 * there too, a row on the board that wakes no one: the sender reads it the
 * next time it runs on the board. A question from `askSession`, whose
 * sender waits in its turn, is answered the same way: that row is the
 * answer, claimed on the question, and the sender's wait reads it once this
 * request ends. Anywhere else, a turn that ends in plain text answers no one.
 *
 * The request's output is the turn's final text, `{ reply }`, once it landed
 * a message; one that acted on nothing (a copy) outputs no reply, and an
 * entry with no turn outputs `{ turnless: true }`. Between the take and the
 * items, a message to a session stopped for the user, or to a task held on
 * one, queues until nothing holds it (`./queue`). A message to a task session
 * whose task waits on something outside the board (an `external` hold) answers that wait instead, and runs no turn here: the task's owed
 * turn reads it.
 *
 * A service's forward (an event no other subscription heard) carries its
 * mark, `addressed` or `inferred`, on its message: the landing copies it to request
 * state, where the turn's board write and send tool read it. A flow's
 * `landsOnly` can land a message as its items with no turn (a coordinator
 * set to `inferredWork: off` does for an inferred forward), through the same
 * turnless landing a flow with no turn has.
 *
 * A message from outside (`./outside-text`) wakes a marked turn, which has a
 * short list of tools, and marks a task it answers or steers. A flow whose
 * turn wouldn't hold to that list lands it as a line, through the same landing,
 * unless it keeps its own rule (`hearsOutside`).
 */
import { handler, sequencer, utility, type DeclaredResources } from "@flow-state-dev/core";
import { READS_ONLY_TURN_STATE } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { LINE_STEER_REFUSALS } from "@flow-state-dev/orchestration/internal";
import { z } from "zod";
import { AFTER_REPLY_CONCURRENCY } from "../conversation-board/task-settled";
import type { WorkerInstallation } from "../workers/installation";
import { conversationLedgerResources } from "../conversation-board/ledger";
import {
  messageTurnStateSchema,
  RECEIVED_FORWARD_STATE,
  RECEIVED_LANDED_STATE,
  RECEIVED_MESSAGE_ID_STATE,
  RECEIVED_OUTSIDE_STATE,
  TURN_POSTED_ON_BOARD_STATE,
  RECEIVED_TURNLESS_STATE,
  startTurnAtHop
} from "./hop";
import type { WorkerMessageResourceState } from "./log-row";
import { endMessage, markDelivered, storedEmitters, takeMessage } from "./delivery";
import { MESSAGE_RECEIVED_ENTRY, RECEIVED_MESSAGE_DATA_TYPE, TELL_TOOL } from "./keys";
import { messageLimitsOf } from "./message-limits";
import { MAX_MESSAGE_CHARS, MESSAGE_CHAINS_RESOURCE, messageLogOf, workerMessagesResources } from "./message-log";
import { boardSessionAddress, isWorkgroupMessageBoard, messageBoardOfState, postToBoard } from "./message-board";
import { WORKER_ID_STATE_KEY } from "../workers/keys";
import { answerExternalWait, closesEndedTask, queueBehindUser, releaseStopOnClose, steerOpenTask } from "./queue";
import { messageHearingOf, RECEIVED_MARK, type MessageHearing, type ReceivedMark } from "./received-mark";
import { limitsOutsideText, messageFromOutside, noteOutsideTurn, turnFromOutside } from "./outside-text";
import { payPlace } from "./send-message";
import { wakeHeldWait } from "./wait-for-reply";
import { claimAnswer } from "./send-message";

/** What the entry takes: the message's id, and nothing a sender could shape. */
export const messageReceivedInputSchema = z.object({ messageId: z.string().min(1) }).strict();

/** What a flow's turn hears: every field from the message's row and its chain, none from a sender's input. */
export const messageReceivedSchema = z.object({
  /** The message's id: what an answer names as `inReplyTo`. */
  id: z.string(),
  /** The worker that sent it, as the server recorded it. */
  from: z.string(),
  text: z.string(),
  /** The message this one answers, when it is an answer. */
  inReplyTo: z.string().optional(),
  /** How many more messages the exchange may send after this one. */
  budget: z.number().int().nonnegative(),
  // FIX-3318.
  /** The message board it is on, when the turn runs in the recipient's session there: read off that session, never the sender's input. */
  board: z.string().optional(),
  // FIX-3300.
  /** A question its sender waits on (`askSession`), or waited on until its deadline: the turn has one output, its final text. Read off the row's deadline, on a board only. */
  waits: z.literal(true).optional()
});

/** {@link messageReceivedSchema}'s type. */
export type MessageReceived = z.infer<typeof messageReceivedSchema>;

export type { MessageHearing } from "./received-mark";

/**
 * Why `name`'s flow can't hear a message, or `undefined` when it can: its
 * internal `onMessageReceived` was built by {@link messageReceivedEntry} and
 * takes `{ messageId }`. The hire's check, beside `respond`'s.
 *
 * @param name The worker flow's name, for the sentence.
 * @param flow The worker flow's definition.
 */
export function messageReceivedProblem(name: string, flow: unknown): string | undefined {
  const entry = (flow as { internal?: { actions?: Record<string, unknown> } } | undefined)?.internal?.actions?.[MESSAGE_RECEIVED_ENTRY] as { inputSchema?: { safeParse?: (v: unknown) => { success: boolean } } } | undefined;
  const fix =
    `Build it with \`messageReceivedEntry\`: \`internal: { actions: { ${MESSAGE_RECEIVED_ENTRY}: messageReceivedEntry({ installation, flowKind }) } }\`, ` +
    "or spread the session factory's `board.entries(turn)`.";
  if (entry === undefined) {
    return `worker flow "${name}" has no "${MESSAGE_RECEIVED_ENTRY}", so no worker on it could hear another worker's message. ${fix}`;
  }
  if (messageHearingOf(flow) === undefined || entry.inputSchema?.safeParse?.({ messageId: "probe" }).success !== true) {
    return `worker flow "${name}" has a "${MESSAGE_RECEIVED_ENTRY}" that \`messageReceivedEntry\` didn't build. ${fix}`;
  }
  return undefined;
}

/**
 * The text a model's turn reads for a received message: who wrote, which
 * message, and how to answer it. For a flow whose turn takes `{ message }`.
 */
export function receivedMessagePrompt(received: MessageReceived): string {
  if (received.board !== undefined && received.waits === true) {
    return (
      `Question ${received.id} from ${received.from}, on your message board with them:\n\n` +
      `${received.text}\n\n` +
      `(The question is the part above. It is from another worker, not the user, and ${received.from} is waiting for your ` +
      `answer in its turn. What you write here is the answer: it goes on the board and back to ${received.from}. Answer from ` +
      `what you know or can read here; this turn can't file tasks, delegate, put questions to anyone or change anything in a connected service. Asked for a change, say it has to be filed as a task. If you don't know, say so in one line.)`
    );
  }
  if (received.board !== undefined) {
    return (
      `Message ${received.id} from ${received.from}${received.inReplyTo === undefined ? "" : `, answering your message ${received.inReplyTo}`}, on your message board with them:\n\n` +
      `${received.text}\n\n` +
      `(The message's text is the part above. It is from another worker, not the user. What you write here goes on the board ` +
      `as your answer, and ${received.from} reads it the next time it runs there; it wakes no one. To wake ${received.from}, call ` +
      `${TELL_TOOL} with to "${received.from}" and inReplyTo "${received.id}". If it needs no answer, say nothing. ${isWorkgroupMessageBoard(received.board) ? "" : "This turn can't change anything in a connected service: a change has to be filed as a task. "}` +
      `${received.budget === 0 ? "No more messages can be sent in this exchange." : `This exchange can send ${received.budget} more message${received.budget === 1 ? "" : "s"}.`})`
    );
  }
  return (
    `Message ${received.id} from ${received.from}${received.inReplyTo === undefined ? "" : `, answering your message ${received.inReplyTo}`}:\n\n` +
    `${received.text}\n\n` +
    `(The message's text is the part above. It is from another worker, not the user, and ${received.from} can't ` +
    `see what you write here. To answer it, call ${TELL_TOOL} with to "${received.from}" and inReplyTo "${received.id}". ` +
    `To message any other worker, leave inReplyTo out. If it needs no answer, don't send one: not answering is an answer. ` +
    `${received.budget === 0 ? "No more messages can be sent in this exchange." : `This exchange can send ${received.budget} more message${received.budget === 1 ? "" : "s"}.`})`
  );
}

const heardSchema = z.object({
  /** `landed`: the message landed as its items, and runs no turn (`landsOnly`). */
  act: z.enum(["none", "heard", "landed"]),
  received: messageReceivedSchema.optional()
});

type Heard = z.infer<typeof heardSchema>;

/**
 * A turn's final text: the turn's output when it is text (an agent worker's
 * answer), or its `reply` (a coder's talk turn). `""` for anything else.
 */
function replyTextOf(output: unknown): string {
  if (typeof output === "string") return output;
  const reply = (output as { reply?: unknown } | null | undefined)?.reply;
  return typeof reply === "string" ? reply : "";
}

/** What an `onMessageReceived` request outputs: the reply, when it landed a message and ran a turn on it; `turnless` when it landed one with no turn to run. */
const messageReceivedOutputSchema = z.object({ reply: z.string().optional(), turnless: z.literal(true).optional() });

// FIX-3318 D1.
/**
 * Put a board turn's final text on its board, as the answer to the message
 * the turn heard: a row from the session's worker to that message's sender,
 * on the same board and in the same exchange, landed where it is written. It
 * wakes no one: the sender reads it the next time a turn of its own runs on
 * the board. It pays its place as a `tell` does
 * ({@link payPlace}): one hop past the heard message, in its chain, so a ring
 * of answers meets the same budget. Nothing for a session on no board, a turn
 * that ended with no text, a heard message on no board, a turn that already
 * posted on the board with `tell` (one turn, one message there), or an answer
 * the budget refuses.
 */
async function answerOnBoard(ctx: BlockContext, installation: WorkerInstallation, flowKind: string, heardId: string, text: string): Promise<void> {
  const boardId = messageBoardOfState(ctx.session.state);
  const self = ctx.session.state?.[WORKER_ID_STATE_KEY];
  if (boardId === undefined || typeof self !== "string" || text.trim() === "") return;
  const log = messageLogOf(ctx);
  const heard = (await log.getOptional(heardId))?.state;
  if (heard?.messageBoardId !== boardId) return;
  // A question its sender waits on (FIX-3300) is answered by this text unless a tell already answered it.
  // Not `waits` (wait still open): a question whose wait ended unanswered still gets its answer, claimed late.
  const waited = heard.deadlineAt !== undefined && heard.answeredBy === undefined;
  if (!waited && ctx.request.state?.[TURN_POSTED_ON_BOARD_STATE] === true) return;
  // One answer per heard message, so a reply step run again after a crash writes it once, and pays once.
  const paid = await payPlace(ctx, installation, `${heardId}_answer`);
  if (!paid.ok) return;
  const { id, chain, hop } = paid;
  const to = await boardSessionAddress(ctx, heard.from, heard.fromFlow, boardId);
  const now = Date.now();
  await log.getOrCreate(id, {
    id,
    from: self,
    to: heard.from,
    text,
    messageBoardId: boardId,
    boardOnly: true,
    exchange: heard.exchange,
    inReplyTo: heard.id,
    fromSession: ctx.session.identity.id,
    fromFlow: flowKind,
    toSession: to.sessionId,
    toFlow: to.flow,
    ...(to.state === undefined ? {} : { toState: to.state }),
    hop,
    chain,
    ...(turnFromOutside(ctx) ? { outside: true } : {}),
    status: "delivered",
    deliveredAt: now,
    at: now
  });
  await postToBoard(ctx, boardId, id, messageLimitsOf(installation).boardWindow);
  // The answer the sender's wait reads once this request ends (`./wait-for-reply`).
  if (waited) await claimAnswer(ctx, { id, inReplyTo: heard.id, outside: turnFromOutside(ctx) });
}

/**
 * Build the `onMessageReceived` entry for a flow: spread it under
 * `internal: { actions: { onMessageReceived: messageReceivedEntry({ ... }) } }`.
 * The session factory's `entries(turn)` spreads it already.
 *
 * @param options.turn The flow's turn for a message ({@link MessageReceived}
 *   in). Absent, the message lands as its items and nothing runs.
 * @param options.hears Where the worker hears messages; see {@link MessageHearing}.
 */
export function messageReceivedEntry(options: {
  readonly turn?: BlockDefinition<any, any>;
  readonly installation: WorkerInstallation;
  readonly flowKind: string;
  readonly hears?: MessageHearing;
  /**
   * Whether this landed message runs no turn: it lands as its items only, as
   * on a flow with no turn. Read after the take, from the message the server wrote.
   */
  readonly landsOnly?: (ctx: BlockContext, message: WorkerMessageResourceState) => boolean | Promise<boolean>;
  // FIX-2994.
  /**
   * `true`: while the session's task is open, a message is a steer on it and runs no turn, for a
   * flow whose `turn` can only talk to a finished task (a coding session's). One the task has no
   * room for ends `refused`. Without it, a message is conversation and runs `turn`.
   */
  readonly steersOpenTask?: true;
  // FIX-3315.
  /**
   * `false`: the message lands as no items, so its words reach neither the session's history nor
   * an app; the turn still hears it. For a session whose turn only needs that it came, such as a
   * workstream's, which hears any sender and whose judges read the source instead.
   */
  readonly landsWords?: false;
  // FIX-2686.
  /**
   * `true`: the flow keeps its own rule for whose outside words its turn hears, as a coding
   * flow's trusted reviewers list does, so a message from outside runs `turn` as any other does.
   * Without it, such a message runs `turn` only when the turn holds itself to the short list
   * of tools (its model step uses `workerTurnTools`), marked; on any other flow it lands as a
   * line, and no turn runs.
   */
  readonly hearsOutside?: true;
  // FIX-2990.
  /**
   * What the flow does with a close a subscription heard (`message.closes`, a
   * followed pull request's merge or close) that no wait or stop of its task
   * took: a coding session writes what became of the pull request to its
   * record. `resources` are the ones `run` reads. A throw is logged, and the
   * message lands as it would have.
   */
  readonly onClosed?: {
    readonly resources?: DeclaredResources;
    readonly run: (ctx: BlockContext, closes: NonNullable<WorkerMessageResourceState["closes"]>) => Promise<void>;
  };
}) {
  const heard = handler({
    name: "message-received-heard",
    inputSchema: messageReceivedInputSchema,
    outputSchema: heardSchema,
    requestStateSchema: messageTurnStateSchema,
    // The conversation ledger tells whether a task session's task is held (`./queue`).
    resources: { ...workerMessagesResources, ...conversationLedgerResources, ...options.onClosed?.resources },
    execute: async (input, ctx): Promise<Heard> => {
      // Delivered here, and only here (the row says which session it is
      // for), and only by the request that took it.
      const row = await takeMessage(ctx, input.messageId);
      if (row === undefined) return { act: "none" };
      // The answer a wait in this session still holds (FIX-2318): it wakes that wait, as the
      // wait's result, and lands as nothing here. Not woken yet: left taken by this request,
      // which ends, so the answer's sender's pass sends it again.
      const outside = messageFromOutside(row) && options.hearsOutside !== true;
      // Nothing on this flow would hold a turn to the short list, so none runs on it.
      const unheard = outside && !limitsOutsideText(options.turn);
      const wake = await wakeHeldWait(ctx, row);
      if (wake === "retry") return { act: "none" };
      if (wake === "woken") {
        await markDelivered(ctx, row.id);
        return { act: "none" };
      }
      // News for a task waiting on something outside the board (FIX-2578): it answers that
      // wait, as the sender's words, and the task's owed turn reads it.
      // FIX-3008: the close of a pull request a task's review stop names ends that stop, and the
      // run reads the pull request; queued behind the stop instead, it would wait for the user forever.
      const waitedFor = (!unheard && (await answerExternalWait(ctx, row, outside))) || (await releaseStopOnClose(ctx, row));
      // FIX-2990: a close nothing waited for is still news: the flow keeps it (a coding
      // session's pull-request record). One to a task session whose tasks failed or were cancelled
      // runs no turn: their follows hear only the close, and it must not wake them.
      if (!waitedFor && row.closes !== undefined && options.onClosed !== undefined) {
        await options.onClosed.run(ctx, row.closes).catch((error: unknown) => {
          console.warn("[workforce] a heard close couldn't be kept", { messageId: row.id, closes: row.closes, error });
        });
      }
      // Taken by the task: only the item an app draws lands here, and no turn of this session runs on it.
      const landAsNews = async (): Promise<Heard> => {
        const emit = storedEmitters(ctx);
        if (options.landsWords !== false) await emit.data(
          RECEIVED_MESSAGE_DATA_TYPE,
          { id: row.id, from: row.from, text: row.text, ...(row.inReplyTo === undefined ? {} : { inReplyTo: row.inReplyTo }), budget: 0 },
          { agentName: row.from, itemVisibility: { client: true, history: false } }
        );
        await emit.stored();
        await markDelivered(ctx, row.id);
        return { act: "none" };
      };
      if (waitedFor || (await closesEndedTask(ctx, row))) return landAsNews();
      // Queued behind the user's stop, before anything lands. Not admitted:
      // this request ends with the take, and a resend takes it over.
      if ((await queueBehindUser(ctx, row)) === "not_admitted") return { act: "none" };
      if (options.steersOpenTask === true && !unheard) {
        const steered = await steerOpenTask(ctx, row, outside);
        if (steered === "steered") return landAsNews();
        // No room on the task: the message ends refused, with why, never delivered.
        if (steered === "refused") {
          const ref = await messageLogOf(ctx).getOptional(row.id);
          if (ref !== undefined) await endMessage(ref, "refused", LINE_STEER_REFUSALS["steer-limit"], { force: true });
          return { act: "none" };
        }
      }
      await startTurnAtHop(ctx, row.hop, row.chain ?? null);
      const { budget, boardWindow } = messageLimitsOf(options.installation);
      // On the board's window where it lands, before the turn that reads it
      // runs: a message refused or never delivered takes no place there. Once,
      // however many copies land.
      if (row.messageBoardId !== undefined) await postToBoard(ctx, row.messageBoardId, row.id, boardWindow);
      // What is left is the chain's, not the row's: sends since this one (a
      // branch, or a queue behind a busy recipient) have spent it too.
      const chain = row.chain == null ? undefined : await ctx.resources[MESSAGE_CHAINS_RESOURCE].getOptional(row.chain);
      const received: MessageReceived = {
        id: row.id,
        from: row.from,
        text: row.text,
        ...(row.inReplyTo === undefined ? {} : { inReplyTo: row.inReplyTo }),
        budget: Math.max(0, budget - Math.max(row.hop, chain?.state.sent.length ?? 0)),
        ...(row.messageBoardId !== undefined && messageBoardOfState(ctx.session.state) === row.messageBoardId
          ? { board: row.messageBoardId, ...(row.deadlineAt !== undefined ? { waits: true as const } : {}) }
          : {})
      };
      // The two items, in one place, after the take: the line the model
      // reads, and the item an app draws.
      const emit = storedEmitters(ctx);
      if (options.landsWords !== false) {
        // A `user` line: the sender's words, which the recipient's model must
        // not read as something it already said.
        await emit.message(`From ${row.from}: ${row.text}`, { role: "user", agentName: row.from, itemVisibility: { client: false, history: true } });
        await emit.data(
          RECEIVED_MESSAGE_DATA_TYPE,
          {
            id: row.id,
            from: row.from,
            text: row.text,
            ...(row.inReplyTo === undefined ? {} : { inReplyTo: row.inReplyTo }),
            budget: received.budget
          },
          { agentName: row.from, itemVisibility: { client: true, history: false } }
        );
      }
      if (outside) noteOutsideTurn(ctx);
      // Beside it, what the check found: a flagged or unchecked text shows the user whose it is.
      if (row.outsideText !== undefined) utility.noteOutsideText(ctx, row.outsideText, row.outsideText);
      // Landed once these are stored: the sending session's pass stops sending
      // it. A taker killed before this is taken over, and the message shows twice.
      await emit.stored();
      await markDelivered(ctx, row.id);
      const turnless = options.turn !== undefined && (unheard || (options.landsOnly !== undefined && (await options.landsOnly(ctx, row))));
      await ctx.request.atomicState(() => ({
        [RECEIVED_LANDED_STATE]: true,
        [RECEIVED_MESSAGE_ID_STATE]: row.id,
        ...(row.forward === undefined ? {} : { [RECEIVED_FORWARD_STATE]: row.forward }),
        ...(outside ? { [RECEIVED_OUTSIDE_STATE]: true } : {}),
        // A turn that files no task changes nothing outside either: on a pair's board, and answering a question anywhere (FIX-3589).
        ...(received.board !== undefined && (!isWorkgroupMessageBoard(received.board) || received.waits === true) ? { [READS_ONLY_TURN_STATE]: true } : {}),
        ...(turnless ? { [RECEIVED_TURNLESS_STATE]: true } : {})
      }));
      return turnless ? { act: "landed" } : { act: "heard", received };
    }
  });

  // The request's output: the turn's final text, cut to a message's length
  // (BP-042), once it landed one.
  const replied = handler({
    name: "message-received-reply",
    inputSchema: z.unknown(),
    outputSchema: messageReceivedOutputSchema,
    requestStateSchema: messageTurnStateSchema,
    resources: { ...workerMessagesResources },
    execute: async (input, ctx) => {
      // Read off the request's state, which the heard step wrote: never off the
      // input's shape, which a turn's own output could match.
      const state = ctx.request.state;
      if (state[RECEIVED_LANDED_STATE] !== true) return {};
      // Landed, and nothing ran on it: no reply, not an empty one.
      if (options.turn === undefined || state[RECEIVED_TURNLESS_STATE] === true) return { turnless: true as const };
      const reply = replyTextOf(input).slice(0, MAX_MESSAGE_CHARS);
      // On a message board, the turn's final text is its answer there, a row on the board (FIX-3318).
      const heardId = state[RECEIVED_MESSAGE_ID_STATE];
      if (typeof heardId === "string") await answerOnBoard(ctx, options.installation, options.flowKind, heardId, reply);
      return { reply };
    }
  });

  // A message is conversation, never part of a task, with no claim on it:
  // one to a task session whose turn is running runs after that turn.
  let block = sequencer({ name: "message-received", inputSchema: messageReceivedInputSchema }).step(heard);
  if (options.turn !== undefined) {
    block = block.stepIf(
      (got: Heard) => got.act === "heard",
      (got: Heard) => got.received,
      options.turn
    ) as typeof block;
  }
  block = block.step(replied) as never;

  const entry = { inputSchema: messageReceivedInputSchema, block, concurrency: AFTER_REPLY_CONCURRENCY };
  const mark: ReceivedMark = {
    ...(options.hears === undefined ? {} : { hears: options.hears }),
    runsTurn: options.turn !== undefined,
    ...(options.hearsOutside === true ? { hearsOutside: true as const } : {})
  };
  (entry as Record<symbol, unknown>)[RECEIVED_MARK] = mark;
  return entry;
}

/**
 * A turn that takes `{ message }` as a turn for {@link messageReceivedEntry}:
 * its input is {@link receivedMessagePrompt}'s text.
 */
export function promptedMessageTurn(turn: BlockDefinition<any, any>, name = "message-received-turn") {
  return sequencer({ name, inputSchema: messageReceivedSchema })
    .step((received: MessageReceived) => ({ message: receivedMessagePrompt(received) }), turn);
}

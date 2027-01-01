// FIX-1989, FIX-2238; FIX-2160; FIX-2318; FIX-2300; FIX-2240; FIX-3299; FIX-3318; FIX-3311.
/**
 * Sending a worker message: the one check every send
 * passes, the log row, and the delivery. The `tell` tool calls it.
 *
 * The check, in order, before anything is written:
 *
 * - the session runs a worker, and the text fits;
 * - a target by task or session (`./message-target`, a session as the app's
 *   `messages.resolveSession` reads it) resolves to a
 *   session of the user's, checked on its own record: refused by name when it
 *   doesn't, and otherwise delivered there;
 * - the recipient is another worker on the user's roster now (one of theirs or
 *   a standard one: another user's worker is simply not there), whose row
 *   reads;
 * - the recipient hears messages by name: a worker whose `onMessageReceived`
 *   hears only in its tasks' sessions (the coder) is refused here,
 *   `task_sessions_only`;
 * - an answer (`inReplyTo`) names a message the recipient sent this worker;
 * - a message its sender waits on (`./wait-for-reply`) lands where a turn
 *   runs on it: one to a flow whose entry runs nothing is refused, `no_reply`;
 * - the budget: one per message a user types (`hop.ts`), at most `perTurn`
 *   per request.
 *
 * The send is paid with its row: its place in the chain is taken in one
 * guarded write that takes it only while the budget has one, and a send
 * refused before that leaves nothing spent.
 *
 * Then the message is owed (`delivery.ts`): the session's pass a
 * wake, and the id on the session's owed list. Then one row is written to the
 * user's message log, and the message is dispatched once to the recipient's
 * `onMessageReceived` where it lands: an answer
 * in the session that sent the original, even after its task ended; a message
 * from a task's session (or a delegate's) to the worker that filed it, in the
 * session that filed it; one from a workgroup's session to another worker in it,
 * on the workgroup's board; any other on the pair's message board, in the
 * recipient's own session there (its derived address, opened by the dispatch
 * when absent), never either worker's long session. An answer to a
 * message on a board goes on that board; a message to a session on a board,
 * from a worker on it, goes on that board too. The row carries the board's
 * id, and the board's window gains it (`./message-board`). A final refusal of that dispatch
 * marks the row refused, and the send says so. An answer whose sender still
 * waits for it goes out the same way; in the sender's session it
 * wakes that wait and is its tool result, not a message (`./wait-for-reply`).
 * Anything else (accepted,
 * thrown, refused for now) leaves the row `unconfirmed` until the recipient
 * takes it, and the sending session's board pass sends it again until then.
 * A session whose flow carries no pass sends on that one dispatch only.
 *
 * The sender, the sessions and the budget come from the sending turn's own
 * session and request state, never from the tool's input.
 */
import type { BlockContext, DispatchOutcome, ResourceRef } from "@flow-state-dev/core/types";
import { withOutcome, errorText } from "@flow-state-dev/core/helpers";
import { sessionIdOfFiling } from "../conversation-board/filing-session";
import { deriveWorkerSessionId, criteriaState, type WorkerSessionCriteria } from "../workers/derive-session-id";
import type { RosterWorker, WorkerInstallation } from "../workers/installation";
import { FILING_FLOW_STATE_KEY, FILING_SESSION_STATE_KEY, FILING_WORKER_STATE_KEY, WORKER_ID_STATE_KEY } from "../workers/keys";
import { newChainId, TURN_CHAIN_STATE, TURN_PAID_STATE, TURN_POSTED_ON_BOARD_STATE, TURN_SENT_STATE, turnChainOf, turnHopOf } from "./hop";
import { carriesPass, dispatchMessage, dropOwed, endMessage, isFinalRefusal, oweMessage } from "./delivery";
import { messageLimitsOf } from "./message-limits";
import { hearsOutsideItself, messageHearingOf, noReplyError, runsMessageTurn } from "./received-mark";
import { turnFromOutside } from "./outside-text";
import { checkTargetSession, checkTaskTarget, type MessageTarget } from "./message-target";
import { boardPostRefusal, boardSessionAddress, messageBoardWorkers, messageBoardOfState, openPairMessageBoard, workgroupOfSession } from "./message-board";
import {
  chainPaused,
  MAX_MESSAGE_CHARS,
  messageChainsOf,
  messageLogOf,
  newMessageId,
  type MessageAddress,
  type WorkerMessageResourceState
} from "./message-log";

/** What a send asks for: the tool's input. */
export interface SendMessageInput {
  /** A worker's id, a task (`{ task }`), or one of the user's conversations (`{ session }`). */
  readonly to: MessageTarget;
  readonly text: string;
  readonly inReplyTo?: string;
}

/** What a send came to. */
export type SendOutcome =
  /** `requestId`: the request the send's own dispatch became, when the host accepted it. */
  | { readonly ok: true; readonly id: string; readonly requestId?: string }
  /** `paused`: the refusal paused the chain, and why (`./loop-check`), for the send's line. */
  | { readonly ok: false; readonly error: string; readonly paused?: ChainPause };

// FIX-3159.
/** Why a chain stopped: the loop check found no progress, or it reached the budget. */
export type ChainPause = "no_progress" | "limit";

/** What a paused send's refusal says first in its tail: its sent line is the user's notice. A publish, which has no line, swaps it out. */
export const PAUSE_NOTICE = "Nothing was sent. The user sees a notice of this pause; don't repeat it.";

/** What a paused send's refusal ends with, so the model neither restates the pause nor carries on. */
const PAUSE_TAIL = `${PAUSE_NOTICE} End your turn.`;

/**
 * Why `sender` can't message `recipient` by name (the roster's row for `to`,
 * or `undefined` when there is none), or `undefined` when it can. The one
 * rule: the send refuses with it, and the tool's description lists only the
 * workers it lets through.
 *
 * @param answering The send answers one of `to`'s messages (`inReplyTo`), so
 *   it lands where that message came from, not by name.
 */
export function recipientRefusal(
  installation: WorkerInstallation,
  sender: string,
  to: string,
  recipient: RosterWorker | undefined,
  answering = false
): string | undefined {
  // An answer to yourself comes from another of your conversations, and goes back there.
  if (to === sender && !answering) return "not_yourself: you can't message yourself.";
  if (recipient === undefined) return `no_worker: no worker "${to}" on your roster.`;
  if (recipient.problem !== undefined) return `worker_unavailable: worker "${to}" can't be messaged: ${recipient.problem}.`;
  // An answer lands in the session its original came from, which is one of
  // the worker's tasks' sessions, so only a message by name is refused.
  if (!answering && messageHearingOf(installation.workerFlows()[recipient.flow]?.flow) === "task-sessions") {
    return (
      `task_sessions_only: "${to}" answers only from its tasks' sessions, so it can't be messaged by name. ` +
      "File it a task instead."
    );
  }
  return undefined;
}

// FIX-2240; FIX-2160.
/**
 * The recipient check a resend runs again: the send's, as it reads
 * now, so a worker fired since the send is refused. A message to a task or a
 * conversation re-runs that target's check on its record; one by
 * name, the roster's, and an answer (`inReplyTo`) keeps the send's answering
 * exception. Not the budget: the row paid it once.
 */
export async function recheckRecipient(
  ctx: BlockContext,
  installation: WorkerInstallation,
  row: Pick<WorkerMessageResourceState, "from" | "to" | "addressedBy" | "toTask" | "toSession" | "inReplyTo">
): Promise<string | undefined> {
  if (row.addressedBy === "task" || row.addressedBy === "session") {
    const checked =
      row.addressedBy === "task" && row.toTask !== undefined
        ? await checkTaskTarget(ctx, installation, row.toTask)
        : await checkTargetSession(ctx, installation, row.toSession, { session: true });
    if (!checked.ok) return checked.error;
    // The resend goes to the session on the row: a task now worked in another
    // session (reassigned) checked that one, not where this message would land.
    if (checked.target.sessionId !== row.toSession) {
      return `task_moved: task "${row.toTask}" is worked in another session now, so this message can't reach it. Send it again if it still matters.`;
    }
    return undefined;
  }
  const recipient = await installation.rosterWorker(ctx, row.to);
  return recipientRefusal(installation, row.from, row.to, recipient, row.inReplyTo !== undefined);
}

/**
 * A worker's own conversation with the running session's user: its derived
 * address on its flow, and the state it is opened with.
 */
export async function conversationAddress(ctx: BlockContext, worker: string, flow: string): Promise<MessageAddress> {
  const identity = ctx.session.identity as { userId?: string; orgId?: string };
  if (identity.userId === undefined || identity.orgId === undefined) {
    throw new Error("A worker message needs a session that names its user and organization.");
  }
  const criteria: WorkerSessionCriteria = { worker };
  return {
    sessionId: await deriveWorkerSessionId({ userId: identity.userId, orgId: identity.orgId, flow, criteria }),
    flow,
    state: criteriaState(criteria)
  };
}

/**
 * The session that filed the running session's work, when `worker` is the
 * worker that filed it: a task's session, or a delegate's, was born naming
 * both (server-written). `undefined` for anything else.
 */
function filingSessionFor(state: Record<string, unknown>, worker: string): MessageAddress | undefined {
  const filing = state[FILING_SESSION_STATE_KEY];
  const flow = state[FILING_FLOW_STATE_KEY];
  if (state[FILING_WORKER_STATE_KEY] !== worker || typeof filing !== "string" || typeof flow !== "string") return undefined;
  return { sessionId: sessionIdOfFiling(filing), flow };
}

/** A send's place: its id, its chain and its hop, or why the budget refused it. */
type Place =
  | { readonly ok: true; readonly id: string; readonly chain: string; readonly hop: number }
  | { readonly ok: false; readonly error: string; readonly paused?: ChainPause };

// FIX-2269.
/**
 * The place a send pays for. One per message a user types: a send's place is
 * its place in its chain's row, and never less than one past its own turn's. A
 * request with no chain behind it (no user's turn, no session's) starts one
 * here, for all its sends. The per-request count is taken first and given back
 * if the chain has no place left, so a refused send spends nothing. A `given`
 * id already paid for (a send repeated after a crash) pays nothing
 * again: neither count takes it twice. A publish pays here too, once however
 * many hear it. A chain the loop check paused (`./loop-check`) has no place
 * left, whatever the budget says.
 */
export async function payPlace(ctx: BlockContext, installation: WorkerInstallation, given: string | undefined): Promise<Place> {
  const limits = messageLimitsOf(installation);
  const chains = messageChainsOf(ctx);
  const floor = turnHopOf(ctx) + 1;
  const budgetRefusal = (hop: number): Place => ({
    ok: false,
    error: `budget: this would be message ${hop} since the user's last line, and the budget is ${limits.budget}. ${PAUSE_TAIL}`,
    paused: "limit"
  });
  const pausedRefusal: Place = {
    ok: false,
    error: `paused: the last messages between workers made no progress, so this chain is paused until the user writes. ${PAUSE_TAIL}`,
    paused: "no_progress"
  };
  /** The place a send takes in a chain that already holds `sent`. */
  const placeAfter = (sent: number) => Math.max(floor, sent + 1);
  const known = turnChainOf(ctx);
  const atomicRequest = (mutator: (s: Readonly<Record<string, unknown>>) => Record<string, unknown>) => ctx.request.atomicState(mutator);
  const paidOf = (current: Readonly<Record<string, unknown>>): string[] =>
    Array.isArray(current[TURN_PAID_STATE]) ? (current[TURN_PAID_STATE] as string[]) : [];
  const reserved = await withOutcome(atomicRequest, (current: Readonly<Record<string, unknown>>) => {
    const sent = typeof current[TURN_SENT_STATE] === "number" ? current[TURN_SENT_STATE] : 0;
    const turnChain = typeof current[TURN_CHAIN_STATE] === "string" ? current[TURN_CHAIN_STATE] : (known ?? newChainId());
    const paid = paidOf(current);
    if (given !== undefined && paid.includes(given)) return { state: {}, result: turnChain };
    if (sent >= limits.perTurn) return { state: {}, result: undefined };
    return {
      state: { [TURN_SENT_STATE]: sent + 1, [TURN_CHAIN_STATE]: turnChain, ...(given === undefined ? {} : { [TURN_PAID_STATE]: [...paid, given] }) },
      result: turnChain
    };
  });
  if (typeof reserved !== "string") {
    return { ok: false, error: `per_request_limit: one request sends at most ${limits.perTurn} messages, and this one has. Nothing was sent.` };
  }
  const chain = reserved;
  const id = given ?? newMessageId();
  const chainRow = await chains.getOrCreate(chain);
  await chainRow.updateState((row) =>
    row.sent.includes(id) || chainPaused(row) || placeAfter(row.sent.length) > limits.budget ? row : { ...row, sent: [...row.sent, id] }
  );
  const place = chainRow.state.sent.indexOf(id);
  if (place < 0) {
    await atomicRequest((current) => {
      const sent = typeof current[TURN_SENT_STATE] === "number" ? current[TURN_SENT_STATE] : 1;
      return { [TURN_SENT_STATE]: Math.max(0, sent - 1), [TURN_PAID_STATE]: paidOf(current).filter((paid) => paid !== id) };
    });
    return chainPaused(chainRow.state) ? pausedRefusal : budgetRefusal(placeAfter(chainRow.state.sent.length));
  }
  const hop = placeAfter(place);
  return { ok: true, id, chain, hop };
}

// FIX-2241.
/**
 * The server's own message's place: one past the sending turn's, in
 * its chain or a new one, written into neither the chain's row nor the
 * request's count, so it costs no budget and no spent one refuses it. Every
 * exempt send in one request shares that hop, intentionally: none is a reply
 * to another, and the hop limit still bounds what each one draws.
 */
function exemptPlace(ctx: BlockContext, given: string | undefined, after?: HopAt): Place {
  // FIX-2630 D2: a published event's delivery lands in its publisher's chain, one past the publishing turn.
  if (after !== undefined) return { ok: true, id: given ?? newMessageId(), chain: after.chain, hop: after.hop + 1 };
  return { ok: true, id: given ?? newMessageId(), chain: turnChainOf(ctx) ?? newChainId(), hop: turnHopOf(ctx) + 1 };
}

/** A turn's place in an exchange: its hop count and its chain. */
interface HopAt {
  readonly hop: number;
  readonly chain: string;
}

// FIX-2241; FIX-2318.
/**
 * Send one message from the running session's worker.
 *
 * @param flowKind The flow the running session runs on.
 * @param from The sending block's name, for the dispatch's provenance.
 * @param options.id A server-chosen id, so a send repeated after a crash is
 *   one message: when its row is already written, the repeat owes nothing,
 *   pays nothing and answers as the row reads (a refusal stays one). From a
 *   flow with no pass, a repeat finding the row never taken dispatches it
 *   again, since nothing else would; a waited send's repeat does too, so its
 *   sender has the request to wait on. Never a model's input.
 * @param options.exempt The server's own message (a task's midway question, a service's delivery): it costs no
 *   budget and no spent one refuses it. Never a model's input.
 * @param options.waitUntil The sender waits for the answer until then (epoch
 *   ms, `./wait-for-reply`): the row's `deadlineAt`, and the dispatch says the
 *   sender waits on it. A waited message to a worker by name goes on the pair's
 *   board even to the worker that filed this session's work. Set by server code,
 *   never by a model.
 */
export async function sendMessage(
  ctx: BlockContext,
  installation: WorkerInstallation,
  flowKind: string,
  input: SendMessageInput,
  from: string,
  options: SendOptions = {}
): Promise<SendOutcome> {
  const { state } = ctx.session;
  const sender = state[WORKER_ID_STATE_KEY];
  if (typeof sender !== "string" || sender.length === 0) return refuse("not_a_worker: this session runs no worker, so it can't send a message.");
  const repeated = await checkTextAndRepeat(ctx, installation, flowKind, input.text, from, options.id);
  if (repeated !== undefined) return repeated;

  // ---- the recipient, and where it lands -----------------------------------
  const log = messageLogOf(ctx);
  const to = input.to;
  let recipientId: string;
  let destination: MessageAddress;
  let exchange: string | undefined;
  let messageBoardId: string | undefined;
  if (typeof to !== "string") {
    // A task's session or a conversation, checked on its record (FIX-2160).
    // Outside text names no other conversation: the turn it woke reaches only its own work (FIX-2686).
    if ("session" in to && turnFromOutside(ctx)) {
      return refuse("outside_text: this turn was started by text from outside, so it can't message another conversation. The user can, by replying here.");
    }
    if (input.inReplyTo !== undefined) {
      return refuse("no_such_message: an answer goes to the worker that sent the message, by its id. Leave inReplyTo out, or send to that worker.");
    }
    const checked =
      "task" in to
        ? await checkTaskTarget(ctx, installation, to.task)
        : await checkTargetSession(ctx, installation, await messageLimitsOf(installation).resolveSession(ctx, to.session), { session: true });
    if (!checked.ok) return refuse(checked.error);
    recipientId = checked.target.worker.id;
    destination = { sessionId: checked.target.sessionId, flow: checked.target.worker.flow };
    // A session on a message board takes the message onto that board, only from a worker on it (FIX-3318).
    if (checked.target.board !== undefined) {
      const refused = await boardPostRefusal(ctx, checked.target.board, sender);
      if (refused !== undefined) return refuse(refused);
      messageBoardId = checked.target.board;
    }
  } else {
    // ---- by name: on the roster, and hearing by name ------------------------
    const named = await installation.rosterWorker(ctx, to);
    const refused = recipientRefusal(installation, sender, to, named, input.inReplyTo !== undefined);
    if (refused !== undefined || named === undefined) return refuse(refused ?? `no_worker: no worker "${to}" on your roster.`);
    recipientId = named.id;
    if (input.inReplyTo !== undefined) {
      const answered = (await log.getOptional(input.inReplyTo))?.state;
      if (answered === undefined || answered.to !== sender || answered.from !== to) {
        return refuse(`no_such_message: inReplyTo "${input.inReplyTo}" names no message "${to}" sent you. Leave inReplyTo out to start a new one.`);
      }
      if (answered.fromSession === ctx.session.identity.id) return refuse("not_yourself: that message came from this session.");
      exchange = answered.exchange;
      if (answered.messageBoardId !== undefined) {
        // On the board the original is on, in the sender's own session there, if the sender is on it (FIX-3318).
        const notOnIt = await boardPostRefusal(ctx, answered.messageBoardId, sender);
        if (notOnIt !== undefined) return refuse(notOnIt);
        messageBoardId = answered.messageBoardId;
        destination = await boardSessionAddress(ctx, to, named.flow, messageBoardId);
      } else {
        // In the session that sent the original, even after its task ended.
        destination = { sessionId: answered.fromSession, flow: answered.fromFlow };
      }
    } else {
      // In a workgroup's session, to another worker in it: on the workgroup's board, in the recipient's
      // session there (FIX-3311). Else, to the worker that filed this session's work: in the session
      // that filed it. Any other worker by name: on the pair's message board, in the recipient's own
      // session there (FIX-3318). A question its sender waits on always goes on a board, where the
      // answering turn claims it (FIX-3300).
      const group = await workgroupWith(ctx, to);
      const filing = group === undefined && options.waitUntil === undefined ? filingSessionFor(state, to) : undefined;
      if (group !== undefined) {
        messageBoardId = group;
        destination = await boardSessionAddress(ctx, to, named.flow, group);
      } else if (filing !== undefined) destination = filing;
      else {
        const pair = await openPairMessageBoard(ctx, sender, to);
        if ("error" in pair) return refuse(pair.error);
        messageBoardId = pair.id;
        destination = await boardSessionAddress(ctx, to, named.flow, messageBoardId);
      }
    }
  }

  // ---- a coding agent is no place for outside words -----------------------
  // Its files and shell aren't held to the short list, so what reaches it is a task the user said yes to.
  if (options.exempt !== true && turnFromOutside(ctx) && hearsOutsideItself(installation.workerFlows()[destination.flow]?.flow)) {
    return refuse(`outside_text: this turn was started by text from outside, so it can't message "${recipientId}", which runs a coding agent. File it a task, which waits for the user's yes, or say here what is needed. Nothing was sent.`);
  }

  // ---- a waited message needs a turn to answer it -------------------------
  // The flow it lands on, which for an answer is the original sender's.
  if (options.waitUntil !== undefined && runsMessageTurn(installation.workerFlows()[destination.flow]?.flow) === false) {
    return refuse(`${noReplyError(recipientId)} Nothing was sent.`);
  }
  const addressed = typeof to === "string" ? {} : "task" in to ? { addressedBy: "task" as const, toTask: to.task } : { addressedBy: "session" as const };
  return sendTo(ctx, installation, flowKind, input, from, options, {
    sender,
    recipientId,
    destination,
    exchange,
    addressed,
    ...(turnFromOutside(ctx) ? { outside: true } : {}),
    ...(messageBoardId === undefined ? {} : { messageBoardId })
  });
}

// FIX-3311.
/** The workgroup board the running session is on, when `to` is another worker in it; `undefined` otherwise. */
async function workgroupWith(ctx: BlockContext, to: string): Promise<string | undefined> {
  const group = workgroupOfSession(ctx);
  if (group === undefined) return undefined;
  return (await messageBoardWorkers(ctx, group))?.includes(to) === true ? group : undefined;
}

// FIX-2534, epic D9.
/** A service's delivery: who it is from, the subscription's session it goes to, and the message. */
interface ServiceMessage {
  /** Where the sending worker would stand: `service:<provider>`. */
  readonly sender: string;
  /** A live subscription's session, the worker it runs, and its flow: the subscription entry is the recipient check. */
  readonly to: { readonly sessionId: string; readonly flow: string; readonly worker: string; readonly state?: Record<string, string> };
  readonly text: string;
  /** The server-chosen id, so a repeat lands once. */
  readonly id: string;
  /** An unheard event forwarded to an unmatched subscription: how it reached it, and its link. */
  readonly forward?: WorkerMessageResourceState["forward"];
  // FIX-3008.
  /** A close heard on a subscription that names what it closes: the mark the message carries. */
  readonly closes?: WorkerMessageResourceState["closes"];
  // FIX-3452.
  /** What the check found in the text it delivers. */
  readonly outsideText?: WorkerMessageResourceState["outsideText"];
  // FIX-2686.
  /** `false` only for a trusted reviewer's words, or the team's own event: the turn it wakes keeps every tool. */
  readonly outside: boolean;
  // FIX-2630 D2.
  /** A published event's publishing turn: the message lands in its chain, one hop past it, instead of the delivering run's. */
  readonly after?: HopAt;
}

/**
 * Send a service's delivery to a subscription's session: the server's own
 * message (no budget), from `service:<provider>`, to the session the
 * subscription entry names. That row is its recipient check, not the roster's
 * or `checkTargetSession`'s. Set by server code from a subscription entry,
 * never by a model.
 */
export async function sendServiceMessage(
  ctx: BlockContext,
  installation: WorkerInstallation,
  flowKind: string,
  message: ServiceMessage,
  from: string
): Promise<SendOutcome> {
  const repeated = await checkTextAndRepeat(ctx, installation, flowKind, message.text, from, message.id);
  if (repeated !== undefined) return repeated;
  return sendTo(
    ctx,
    installation,
    flowKind,
    { text: message.text },
    from,
    { id: message.id, exempt: true, ...(message.after === undefined ? {} : { after: message.after }) },
    {
      sender: message.sender,
      recipientId: message.to.worker,
      destination: { sessionId: message.to.sessionId, flow: message.to.flow, ...(message.to.state === undefined ? {} : { state: message.to.state }) },
      addressed: { addressedBy: "session" as const },
      ...(message.forward === undefined ? {} : { forward: message.forward }),
      ...(message.closes === undefined ? {} : { closes: message.closes }),
      ...(message.outsideText === undefined ? {} : { outsideText: message.outsideText }),
      outside: message.outside
    }
  );
}

// FIX-3536.
/**
 * Write to a worker by name, in its own conversation with the running user,
 * as a service with no worker of its own. The turn it wakes is held as one
 * outside text woke: the service's words may quote anybody's.
 *
 * The block declares `installation.resources` and `workerMessagesResources`.
 *
 * @param message.id Server-chosen, so a repeat lands once.
 * @returns Why it wasn't sent, or nothing.
 */
export async function messageWorkerAsService(
  ctx: BlockContext,
  installation: WorkerInstallation,
  flowKind: string,
  message: { readonly sender: string; readonly worker: string; readonly text: string; readonly id: string },
  from: string
): Promise<string | undefined> {
  const recipient = await installation.rosterWorker(ctx, message.worker);
  const refused = recipientRefusal(installation, message.sender, message.worker, recipient);
  if (refused !== undefined || recipient === undefined) return refused;
  const to = { ...(await conversationAddress(ctx, recipient.id, recipient.flow)), worker: recipient.id };
  const sent = await sendServiceMessage(ctx, installation, flowKind, { sender: message.sender, to, text: message.text, id: message.id, outside: true }, from);
  return sent.ok ? undefined : sent.error;
}

/** What a send is given beside its input. Server code only, never a model's input. */
interface SendOptions {
  readonly id?: string;
  readonly exempt?: true;
  /** With `exempt`: the place is one past this turn's, in its chain (a published event's delivery). */
  readonly after?: HopAt;
  readonly waitUntil?: number;
}

const refuse = (error: string): SendOutcome => ({ ok: false, error });

/**
 * What every send checks before its recipient: the text, then whether a send
 * under `id` was already written. Answers the send when it ends here, or
 * `undefined` to go on.
 */
async function checkTextAndRepeat(
  ctx: BlockContext,
  installation: WorkerInstallation,
  flowKind: string,
  text: string,
  from: string,
  givenId: string | undefined
): Promise<SendOutcome | undefined> {
  if (text.trim().length === 0) return refuse("empty_message: say something.");
  if (text.length > MAX_MESSAGE_CHARS) {
    return refuse(`message_too_long: a message holds at most ${MAX_MESSAGE_CHARS} characters; this one has ${text.length}. Nothing was sent.`);
  }
  const writtenRef = givenId === undefined ? undefined : await messageLogOf(ctx).getOptional(givenId);
  const written = writtenRef?.state;
  if (writtenRef === undefined || written === undefined) return undefined;
  // The repeat answers what the first send did: an ended row stays a refusal.
  if (written.status === "refused" || written.status === "undeliverable") {
    return refuse(`not_delivered: the message to "${written.to}" was ${written.status} (${written.reason ?? "no reason was given"}).`);
  }
  // A flow with no pass sends on its own dispatch only, so a repeat finding
  // the row never taken (the first send ended between the write and the
  // dispatch) sends it again; the take keeps it once. A waited send's repeat
  // sends it again too, pass or not (FIX-2269): its sender waits on the
  // request that dispatch starts, and a resend from the pass leaves it none
  // to follow.
  const resends = carriesPass(installation, flowKind);
  if (written.status === "unconfirmed" && written.takenBy === undefined && (written.deadlineAt !== undefined || !resends)) {
    return markAnswer(ctx, written, await dispatchOnce(ctx, writtenRef, written, from, resends));
  }
  return markAnswer(ctx, written, { ok: true, id: written.id });
}

/** A send's checked recipient: who it is from and to, where it lands, and how the row says it was addressed. */
interface Resolved {
  readonly sender: string;
  readonly recipientId: string;
  readonly destination: MessageAddress;
  readonly exchange?: string;
  readonly addressed: Pick<WorkerMessageResourceState, "addressedBy" | "toTask">;
  /** A service's forward: the mark the message carries. */
  readonly forward?: WorkerMessageResourceState["forward"];
  /** What a subscription's close ends: the mark the message carries. */
  readonly closes?: WorkerMessageResourceState["closes"];
  /** What the check found in a service's text: the mark the message carries. */
  readonly outsideText?: WorkerMessageResourceState["outsideText"];
  /** Whether outside text wrote it, or woke the turn that sends it: the mark the message carries. */
  readonly outside?: boolean;
  /** The message board it goes on, checked: the sender is on it. */
  readonly messageBoardId?: string;
}

/** Every send's tail, once its recipient is checked: the budget, the owed id, the row, then one dispatch. */
async function sendTo(
  ctx: BlockContext,
  installation: WorkerInstallation,
  flowKind: string,
  input: Pick<SendMessageInput, "text" | "inReplyTo">,
  from: string,
  options: SendOptions,
  resolved: Resolved
): Promise<SendOutcome> {
  const { destination } = resolved;
  // ---- the budget ----------------------------------------------------------
  // The server's own message costs none (FIX-2241); every other send pays its place.
  const paid = options.exempt === true ? exemptPlace(ctx, options.id, options.after) : await payPlace(ctx, installation, options.id);
  if (!paid.ok) return paid;
  const { id, chain, hop } = paid;

  // ---- owed, the row, then one dispatch ------------------------------------
  const resends = carriesPass(installation, flowKind);
  if (resends) await oweMessage(ctx, id);
  const row: WorkerMessageResourceState = {
    id,
    from: resolved.sender,
    to: resolved.recipientId,
    ...resolved.addressed,
    ...(resolved.forward === undefined ? {} : { forward: resolved.forward }),
    ...(resolved.closes === undefined ? {} : { closes: resolved.closes }),
    ...(resolved.outsideText === undefined ? {} : { outsideText: resolved.outsideText }),
    ...(resolved.outside === undefined ? {} : { outside: resolved.outside }),
    text: input.text,
    ...(resolved.messageBoardId === undefined ? {} : { messageBoardId: resolved.messageBoardId }),
    exchange: resolved.exchange ?? id,
    ...(input.inReplyTo === undefined ? {} : { inReplyTo: input.inReplyTo }),
    fromSession: ctx.session.identity.id,
    fromFlow: flowKind,
    toSession: destination.sessionId,
    toFlow: destination.flow,
    ...(destination.state === undefined ? {} : { toState: destination.state }),
    hop,
    chain,
    ...(options.waitUntil === undefined ? {} : { deadlineAt: options.waitUntil }),
    status: "unconfirmed",
    at: Date.now()
  };
  const ref = await messageLogOf(ctx).getOrCreate(id, row);
  // The board's window takes the message where it lands (`./message-received-entry`), so one refused
  // or never delivered holds no place there.
  // An answer claims the message it answers before it goes out, so a crash
  // after the dispatch can't leave room for a second answer; a refused one
  // gives the claim back. One its sender still waits for goes out the same way:
  // landing in the sender's session, it wakes that wait (`wakeHeldWait`, FIX-2318).
  await claimAnswer(ctx, row);
  const outcome = await dispatchOnce(ctx, ref, row, from, resends);
  if (!outcome.ok) await releaseAnswer(ctx, row);
  // A turn that told its own board has posted there: its final text stays off it.
  else if (resolved.messageBoardId !== undefined && resolved.messageBoardId === messageBoardOfState(ctx.session.state)) {
    await ctx.request.patchState({ [TURN_POSTED_ON_BOARD_STATE]: true });
  }
  return outcome;
}

// FIX-2318.
/**
 * Claim `row` as the one answer to a message its sender waits on:
 * `answeredBy`, written once. A waiting sender's end of the wait writes
 * `waitEndedAt` only while this is unset, so a claimed answer is either that
 * wait's or a message.
 */
export async function claimAnswer(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "inReplyTo" | "outside">): Promise<void> {
  // A turn outside text woke answers no wait: its words would reach a running turn that has every
  // tool. They land as a message instead (FIX-2686).
  if (row.inReplyTo === undefined || row.outside === true) return;
  const asked = await messageLogOf(ctx).getOptional(row.inReplyTo);
  if (asked?.state.deadlineAt !== undefined && asked.state.answeredBy === undefined) {
    await asked.updateState((current) => (current.answeredBy === undefined ? { ...current, answeredBy: row.id } : current));
  }
}

/** Give back {@link claimAnswer}'s claim when `row`'s send was refused: a refused answer answers nothing. */
async function releaseAnswer(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "inReplyTo">): Promise<void> {
  if (row.inReplyTo === undefined) return;
  const asked = await messageLogOf(ctx).getOptional(row.inReplyTo);
  if (asked?.state.answeredBy === row.id) {
    await asked.updateState((current) => {
      if (current.answeredBy !== row.id) return current;
      const { answeredBy: _answeredBy, ...rest } = current;
      return rest;
    });
  }
}

/** {@link claimAnswer} for a repeat of a send that went out: the first send's claim, if its process ended before it. */
async function markAnswer(ctx: BlockContext, row: Pick<WorkerMessageResourceState, "id" | "inReplyTo" | "outside">, outcome: SendOutcome): Promise<SendOutcome> {
  if (outcome.ok) await claimAnswer(ctx, row);
  return outcome;
}

/**
 * Dispatch `row` once and answer the send: a final refusal ends the row and
 * is the answer; anything else is recorded on the row for the pass to send
 * again, and the send is ok.
 *
 * @param resends The sending flow carries a pass, which owes `row`'s id.
 */
async function dispatchOnce(
  ctx: BlockContext,
  ref: ResourceRef<WorkerMessageResourceState>,
  row: WorkerMessageResourceState,
  from: string,
  resends: boolean
): Promise<SendOutcome> {
  const { id } = row;
  let outcome: DispatchOutcome | undefined;
  try {
    outcome = await dispatchMessage(ctx, row, from, row.deadlineAt !== undefined);
  } catch (error) {
    // It may have started: the pass sends it again, and the take keeps it once.
    await ref.patchState({ reason: errorText(error) });
  }
  if (outcome !== undefined && !outcome.ok) {
    const reason = `${outcome.refused}: ${outcome.detail}`;
    if (isFinalRefusal(outcome.refused) && (await endMessage(ref, "refused", reason, { told: true }))) {
      if (resends) await dropOwed(ctx, [id]);
      return { ok: false, error: `not_delivered: the message to "${row.to}" was refused (${reason}).` };
    }
    await ref.patchState({ reason });
  }
  return { ok: true, id, ...(outcome?.ok === true ? { requestId: outcome.requestId } : {}) };
}

// FIX-2241.
/**
 * The mark `messageReceivedEntry` puts on the entry it builds, and its
 * readers. A leaf: the send, the target check and the midway question's fill
 * read a flow's mark here without importing the entry, whose own imports
 * reach the board.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerSessionCriteria } from "../workers/derive-session-id";
import { MESSAGE_RECEIVED_ENTRY } from "./keys";

/**
 * Where a worker hears messages. `"task-sessions"`: only in its tasks'
 * sessions, so a message to it by name is refused before anything is written
 * (`task_sessions_only`). Absent: wherever a message lands.
 */
export type MessageHearing = "task-sessions";

// FIX-3318.
/**
 * Which of the recipient's sessions a tell by name lands in, picked by the
 * recipient's flow: the session's criteria beside the worker (`{}` is its
 * conversation with the user, `{ messageBoardId }` its session on a board), or
 * `undefined` for the default (the conversation when `userVisible`, the pair's
 * board otherwise). Run in the sending turn. The server derives the session
 * from the pick, for the sending user and the recipient, so a pick reaches no
 * other user's or worker's session; one on a board the sender isn't on is
 * refused.
 */
export type MessageSessionPicker = (
  ctx: BlockContext,
  message: { readonly from: string; readonly userVisible: boolean }
) => Omit<WorkerSessionCriteria, "worker"> | undefined | Promise<Omit<WorkerSessionCriteria, "worker"> | undefined>;

/**
 * The mark `messageReceivedEntry` puts on what it builds.
 * Enumerable, so it survives the spreads a flow is built with; a registered
 * symbol, so two installed copies of this package read each other's mark.
 */
export const RECEIVED_MARK = Symbol.for("@flow-state-dev/workforce/message-received");

/** What the mark carries. */
export interface ReceivedMark {
  readonly hears?: MessageHearing;
  /** Whether the entry runs a turn on a message, so a message asking it for a reply gets one. Absent on a mark built before it said (read as unknown). */
  readonly runsTurn?: boolean;
  /** Which of its sessions a tell by name lands in; absent, the default. */
  readonly messageSession?: MessageSessionPicker;
}

/** The mark on `flow`'s `onMessageReceived`, or `undefined` for a flow with no entry `messageReceivedEntry` built. */
function receivedMarkOf(flow: unknown): ReceivedMark | undefined {
  const entry = (flow as { internal?: { actions?: Record<string, unknown> } } | undefined)?.internal?.actions?.[MESSAGE_RECEIVED_ENTRY];
  if (typeof entry !== "object" || entry === null) return undefined;
  return (entry as Record<symbol, ReceivedMark | undefined>)[RECEIVED_MARK];
}

/**
 * Where `flow`'s worker hears messages: the `hears` its `onMessageReceived`
 * declares, `"anywhere"` when it declares none, or `undefined` when the flow
 * has no entry `messageReceivedEntry` built. The one reader of `hears`: the
 * hire, the send and the tool's list all read it here.
 */
export function messageHearingOf(flow: unknown): MessageHearing | "anywhere" | undefined {
  const mark = receivedMarkOf(flow);
  if (mark === undefined) return undefined;
  return mark.hears ?? "anywhere";
}

/** The session picker `flow`'s `onMessageReceived` declares, or `undefined` for the default landing. */
export function messageSessionOf(flow: unknown): MessageSessionPicker | undefined {
  return receivedMarkOf(flow)?.messageSession;
}

/**
 * Whether `flow`'s `onMessageReceived` runs a turn on a message: `false` for
 * an entry built with no turn, so nothing of its own ever answers a message
 * asking it for a reply;
 * `undefined` when the flow says nothing (no entry `messageReceivedEntry`
 * built, or a mark from before it said).
 */
export function runsMessageTurn(flow: unknown): boolean | undefined {
  return receivedMarkOf(flow)?.runsTurn;
}

// FIX-2300.
/**
 * Why a message its sender waits on can't be answered: `to`'s flow runs
 * nothing on a message. The send refuses with it before anything is written
 * where it can tell.
 */
export function noReplyError(to: string): string {
  return `no_reply: "${to}" takes messages but runs nothing on them, so no reply comes back. Tell it without waiting, or file it a task.`;
}

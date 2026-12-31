// FIX-2241.
/**
 * The mark `messageReceivedEntry` puts on the entry it builds, and its
 * readers. A leaf: the send, the target check and the midway question's fill
 * read a flow's mark here without importing the entry, whose own imports
 * reach the board.
 */
import { MESSAGE_RECEIVED_ENTRY } from "./keys";

/**
 * Where a worker hears messages. `"task-sessions"`: only in its tasks'
 * sessions, so a message to it by name is refused before anything is written
 * (`task_sessions_only`). Absent: wherever a message lands.
 */
export type MessageHearing = "task-sessions";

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
  // FIX-2686.
  /** Whether the flow decides itself whose outside words its turn hears (`hearsOutside`), so no other worker's turn that outside text woke may message it. */
  readonly hearsOutside?: true;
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

// FIX-2686.
/** Whether `flow` keeps its own rule for outside words (`messageReceivedEntry`'s `hearsOutside`): a coding flow, or the pull request workstream. */
export function hearsOutsideItself(flow: unknown): boolean {
  return receivedMarkOf(flow)?.hearsOutside === true;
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

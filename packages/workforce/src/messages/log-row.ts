// FIX-1989.
/**
 * A message log row's shape and the log's pinned names: a leaf
 * module (zod only), so a browser reads the log with the schema the server
 * writes it with. The log itself is `message-log.ts`.
 *
 * The message log: one row per message a worker sent another, in
 * the user's own scope. What the Messages view reads, what an answer is routed
 * by (the row keeps where an answer to it goes), and what survives a restart.
 *
 * Written by the server only, from the sending turn's own session: the sender,
 * the hop count and the sessions are never tool input.
 */
import type { utility } from "@flow-state-dev/core";
import { z } from "zod";

/** Where the rows live, one per message, at user scope. **Pinned**: persisted, and read by an app's messages view. */
export const WORKER_MESSAGES_PATTERN = "workforce/messages/*";

/** The accessor a flow declares the log under. */
export const WORKER_MESSAGES_RESOURCE = "workforceMessages";

// BP-042.
/** The longest text a message may carry. A longer one is refused, not cut. */
export const MAX_MESSAGE_CHARS = 8_000;

/** Core's `OutsideTextNotice`, spelled here because a browser loads this module and must not load core's blocks. */
const outsideTextNoticeSchema = z.object({
  verdict: z.enum(["clear", "flagged", "unchecked"]),
  score: z.number().optional(),
  reason: z.enum(["too-long", "refused"]).optional(),
  error: z.string().optional(),
  source: z.string(),
  author: z.string().optional()
}) satisfies z.ZodType<utility.OutsideTextNotice>;

/** Where a message is delivered: a session on a worker flow, and the state it starts with when it isn't there yet. */
const messageAddressSchema = z
  .object({
    sessionId: z.string().min(1),
    flow: z.string().min(1),
    /** Present when the session is a worker's derived conversation, which the delivery opens when absent. */
    state: z.record(z.string()).optional()
  })
  .strict();

export type MessageAddress = z.infer<typeof messageAddressSchema>;

// FIX-2240.
/**
 * What became of a message: `unconfirmed` until the recipient's
 * `onMessageReceived` takes it; `delivered` once it landed there; `refused`,
 * final; `undeliverable` once it was owed past the host's debt age.
 */
export const MESSAGE_STATUSES = ["unconfirmed", "delivered", "refused", "undeliverable"] as const;

/** One message. */
export const workerMessageResourceStateSchema = z.object({
  id: z.string().min(1),
  /** The sending worker's id. */
  from: z.string().min(1),
  /** The recipient worker's id. */
  to: z.string().min(1),
  // FIX-2160.
  /**
   * How the sender addressed it: by a task (`task`) or a conversation
   * (`session`). Absent when by the worker's name, as on every row from before.
   */
  addressedBy: z.enum(["task", "session"]).optional(),
  /** The task it was addressed to, when `addressedBy` is `task`. */
  toTask: z.string().min(1).optional(),
  // FIX-2538 D2.
  /**
   * A service's delivery of an event no other subscription heard, to a
   * coordinator's unmatched subscription: `addressed` when the event asks the app's
   * agent, `inferred` when nobody asked, and the event's link. Written by the
   * delivery from the event, never from model input. Absent on every other message.
   */
  forward: z.object({ as: z.enum(["addressed", "inferred"]), url: z.string() }).strict().optional(),
  // FIX-3008.
  /**
   * A service's delivery of a close to a subscription that hears it, naming what
   * closed (`event`, `key`, from the subscription's `closes`): it ends a task's stop that
   * names the same (a review of work on that pull request). Server-written from the
   * subscription, never from model input. Absent on every other message.
   */
  closes: z.object({ event: z.string().min(1), key: z.string().min(1), outcome: z.string().min(1).max(40).optional() }).strict().optional(),
  text: z.string(),
  // FIX-3452.
  /**
   * What the check found in a service's delivery of an outside text, and whose text it is. Written by the
   * delivery, never from model input or the event. Absent on every other message, and when nothing is checked.
   */
  outsideText: outsideTextNoticeSchema.optional(),
  // FIX-2686.
  /**
   * Whether outside text wrote it, or a turn outside text woke: the turn it wakes is limited
   * (`./outside-text`). `false` on a service's delivery of a trusted reviewer's words, or of the
   * team's own event. Server-written, never from model input or the event. Absent on any other
   * worker's message; on a service's, absent reads as `true`.
   */
  outside: z.boolean().optional(),
  // FIX-3318 D2.
  /**
   * The message board the message is on: a pair's (`pair:<a>:<b>`), or the
   * board a target session carries. Written by the send from the sender and
   * the target the server checked, never from a tool's input. Absent on a
   * message off any board (to a task, a conversation, a filer, a service's).
   */
  messageBoardId: z.string().min(1).optional(),
  /** The first message's id in this exchange: a message's own id, or the exchange of the message it answers. */
  exchange: z.string().min(1),
  /** The message this one answers. */
  inReplyTo: z.string().optional(),
  /** The session the sending turn ran in: where an answer to this message lands. */
  fromSession: z.string().min(1),
  /** The flow the sending session runs on. */
  fromFlow: z.string().min(1),
  /** Where this message was delivered; for a {@link boardOnly} answer, where it would land, a session that may not exist. */
  toSession: z.string().min(1),
  // FIX-3318.
  /**
   * An answering turn's final text, posted on the board and dispatched nowhere:
   * its `toSession` names no session it reached. Server-written; absent on every
   * other message.
   */
  boardOnly: z.literal(true).optional(),
  toFlow: z.string().min(1),
  /** The state a derived conversation is opened with, so a resend opens it too when the first dispatch never did. */
  toState: z.record(z.string()).optional(),
  /** How many worker messages this one is from the last user's turn, counted across the whole exchange. */
  hop: z.number().int().min(1),
  /** The chain the hop is counted in: the user's turn the exchange descends from. Absent on rows from before rows carried one. */
  chain: z.string().min(1).optional(),
  status: z.enum(MESSAGE_STATUSES),
  /** Why it was refused or couldn't be delivered, or why its last send failed. */
  reason: z.string().optional(),
  // FIX-2318; FIX-3299.
  /**
   * When the sender stops waiting for the answer in its own turn (epoch ms): set
   * only on a message its sender waits on (`./wait-for-reply`), never from a
   * tool's input. An answer given while it still waits is the wait's result;
   * one after reaches it as a message.
   */
  deadlineAt: z.number().optional(),
  // FIX-2318.
  /**
   * When the waiting sender stopped waiting with no answer yet:
   * written once, guarded against `answeredBy`, so the answer that comes after
   * goes to it as a message and never into a wait that ended.
   */
  waitEndedAt: z.number().optional(),
  // FIX-2318.
  /**
   * The wait gate the waiting sender parks on now, and its request,
   * written before each park: the answer, landing in the sender's session,
   * resumes it there, so a turn that answers and goes on doesn't keep the
   * sender waiting.
   */
  waitGate: z.object({ gateId: z.string().min(1), requestId: z.string().min(1) }).optional(),
  // FIX-2310.
  /** The answer a waiting sender took as its wait's result, once one did: set once, so a wait reads one answer. */
  answeredBy: z.string().min(1).optional(),
  // FIX-2239.
  /**
   * Why a taken message waits before it lands: its session is
   * stopped for the user, or its task is held on one. Cleared when it lands.
   */
  queuedBehind: z.literal("user").optional(),
  // FIX-2123.
  /** The `onMessageReceived` request that took it (the take, on a message). */
  takenBy: z.string().min(1).optional(),
  /** The request it landed in. Set once. */
  deliveredAs: z.string().min(1).optional(),
  deliveredAt: z.number().optional(),
  /** How often the sending session's pass has sent it again, and when last. */
  resent: z.object({ n: z.number().int().min(1), at: z.number() }).optional(),
  /** When the sending session was told it was refused or couldn't be delivered. */
  toldAt: z.number().optional(),
  /** When it was sent, in ms. */
  at: z.number()
});

export type WorkerMessageResourceState = z.infer<typeof workerMessageResourceStateSchema>;

// FIX-2771 D1.
/**
 * A message still open: on its way (`unconfirmed`), or waited on for an answer
 * that hasn't come (a `deadlineAt` and no `answeredBy`) and neither refused nor
 * undeliverable. What the message log's `open` index holds, and so what the
 * worker messages view answers.
 */
export function isOpenMessage(message: WorkerMessageResourceState): boolean {
  if (message.status === "unconfirmed") return true;
  return message.deadlineAt !== undefined && message.answeredBy === undefined && message.status !== "refused" && message.status !== "undeliverable";
}

// FIX-2848 D1.
/**
 * What workforce's conversation lines carry: the `value` of each `data` item
 * the server writes for an app to draw (`workforce:received`, `:sent`,
 * `:task`, `:result`), and the key that ties a line to the tool call that
 * wrote it.
 *
 * A line written inside a tool call is keyed by that call's logical id
 * (`${requestId}:${path}`), so React's `conversationLines` reads the call as
 * this line and not as a step, and a second write in the same call (a waited
 * send's answer) replaces the first. The browser entry exports the types.
 */
import { logicalBlockIdOf } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { SENT_MESSAGE_DATA_TYPE } from "./keys";

/** A message another worker sent this one (`workforce:received`). */
export type ReceivedMessageValue = {
  /** The message's id: what an answer names as `inReplyTo`. */
  id: string;
  /** The worker that sent it. */
  from: string;
  text: string;
  /** The message this one answers, when it is an answer. */
  inReplyTo?: string;
  /** How many more messages the exchange may send. */
  budget: number;
};

/** Who a sent message went to: a worker's id, a worker's main session, the session that works a task, or one of the user's conversations. */
export type SentMessageTarget = string | { main: string } | { task: string } | { session: string };

// FIX-3300.
/** How an `askSession` stands (`./wait-for-reply`): `waiting` until the answer or the deadline, then the call's result; `error` says why a `failed` one got no answer. */
export type SentMessageWait = { status: "waiting" | "answered" | "running" | "failed"; reply?: string; error?: string; recipient?: "waiting_on_person" };

/** A message this worker sent (`workforce:sent`). One per call: a refused send is a line too, saying why. */
export type SentMessageValue = {
  to: SentMessageTarget;
  text: string;
  /** The message's id, once it was sent. */
  messageId?: string;
  /** The message it answers. */
  inReplyTo?: string;
  /** An `askSession`: it waits for the answer in this turn. The line is written again when it ends, under the same key. */
  wait?: SentMessageWait;
  /** Why nothing was sent: the send's own error. */
  refused?: string;
  /**
   * The refusal paused the chain: the loop check found the workers going in
   * circles (`no_progress`), or the chain reached its budget (`limit`). An app
   * draws a quiet notice from it, never from `refused`'s text.
   */
  paused?: "no_progress" | "limit";
};

/** A task this conversation filed (`workforce:task`). */
export type FiledTaskValue = {
  taskId: string;
  /** The task's title, else its goal. */
  title: string;
  /** The worker it is for, when the filing named one. */
  assignee?: string;
};

/** A task this conversation filed ended (`workforce:result`), under the worker that ran it. */
export type TaskResultValue = {
  taskId: string;
  /** The worker that ran it. */
  from?: string;
  title: string;
  /** What the board said of the ending, as its message beside this line says it. */
  text: string;
  ending: "completed" | "errored" | "cancelled";
};

/**
 * The key a line written in `ctx` carries: the logical id of the tool call
 * that runs it, which ties the line to that call, also from a block the tool
 * runs inside it (`tell` is a sequencer). `undefined` outside
 * a tool call (a board pass, an entry): the line stands alone.
 */
export function callLineKey(ctx: unknown): string | undefined {
  const logical = logicalBlockIdOf(ctx as Parameters<typeof logicalBlockIdOf>[0]);
  if (logical === undefined) return undefined;
  // `${requestId}:${path}`: a tool call's own segment is `tool[name][callId]`; what the tool runs inside it follows.
  const colon = logical.indexOf(":");
  const segments = logical.slice(colon + 1).split("/");
  for (let at = segments.length - 1; at >= 0; at -= 1) {
    if (segments[at]!.startsWith("tool[")) return `${logical.slice(0, colon + 1)}${segments.slice(0, at + 1).join("/")}`;
  }
  return undefined;
}

// FIX-2848 D1.
/**
 * Write a sent line (`workforce:sent`) for an app to draw, keyed by the
 * call, so a second write (an `askSession`'s answer) replaces the first.
 * Client-only: the model reads the call itself.
 */
export function writeSentLine(ctx: BlockContext, value: SentMessageValue): void {
  const key = callLineKey(ctx);
  ctx.emit.data(SENT_MESSAGE_DATA_TYPE, value, { ...(key === undefined ? {} : { key }), itemVisibility: { client: true, history: false } });
}

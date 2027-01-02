// FIX-1989.
/**
 * The message log: the user-scoped collection the rows in
 * `log-row.ts` live in, and how a block reaches it. Beside it, the chain rows
 * the hop limit counts an exchange in (`hop.ts`).
 */
import { canHoldWait } from "@flow-state-dev/core/internal";
import { defineResourceCollection } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { collectionAt } from "@flow-state-dev/core/helpers";
import { RECEIVED_MESSAGE_ID_STATE } from "./hop";
import { MESSAGE_BOARDS_RESOURCE, messageBoardOfState, messageBoardsCollection, onPairMessageBoard } from "./message-board";
import { isOpenMessage, WORKER_MESSAGES_PATTERN, WORKER_MESSAGES_RESOURCE, workerMessageResourceStateSchema, type WorkerMessageResourceState } from "./log-row";

export * from "./log-row";

// FIX-2771 D1.
/** The index a message is found by under its sender and its recipient while it is open (`isOpenMessage`). */
export const OPEN_MESSAGES_INDEX = "open";

// FIX-2771 D1.
/** The index an answer is found by under the id of the message it answers. */
export const IN_REPLY_TO_INDEX = "inReplyTo";

/**
 * The log, at `workforce/messages/*` in the user's scope. Shared across flows:
 * a message runs between whatever flows its two workers run on, and the
 * roster flow declares it so an app reads it.
 */
export const workerMessagesCollection = defineResourceCollection({
  pattern: WORKER_MESSAGES_PATTERN,
  scope: "user",
  flowIsolation: false,
  prefetchMode: "lazy",
  stateSchema: workerMessageResourceStateSchema,
  // The user's own rows, read by an app's Messages view; nobody writes them but the server.
  client: { state: { read: true } },
  // FIX-2771 D1: what the worker messages view finds rows by. Changing what an
  // index function returns for rows already stored needs a `version` bump on
  // its declaration (`{ version: 2, value }`): the bump is what rebuilds the
  // index from the rows (`ResourceIndexDeclaration`).
  indexes: {
    [OPEN_MESSAGES_INDEX]: (_key, message) => (isOpenMessage(message) ? [message.from, message.to] : null),
    [IN_REPLY_TO_INDEX]: (_key, message) => message.inReplyTo
  }
});

// FIX-2775.
/** The log's definition, for a browser read of the caller's own messages: `useResource(workerMessagesResource, { all: true })`. */
export const workerMessagesResource = workerMessagesCollection;

/** Where the chain rows live, one per user's turn whose exchange sent a message. **Pinned**: persisted. */
const MESSAGE_CHAINS_PATTERN = "workforce/message-chains/*";

/** The accessor a flow declares the chain rows under. */
export const MESSAGE_CHAINS_RESOURCE = "workforceMessageChains";

// FIX-3159.
/** What the loop check said of one window: whether its messages made progress, or that the check failed. */
export const loopCheckVerdictSchema = z.enum(["progress", "no_progress", "failed"]);

/** One window's check: its number (window k holds messages 6k-5 to 6k), the verdict, and the check's one-line reason. */
const loopCheckSchema = z.object({
  window: z.number().int().positive(),
  verdict: loopCheckVerdictSchema,
  reason: z.string(),
  at: z.number()
});

/**
 * One chain: the ids of the messages sent in it, in the order their sends
 * counted, and the loop check's verdict on each window it judged. A
 * `no_progress` verdict pauses the chain ({@link chainPaused}).
 */
const messageChainResourceStateSchema = z.object({
  sent: z.array(z.string()).default([]),
  checks: z.array(loopCheckSchema).default([])
});

export type MessageChainResourceState = z.infer<typeof messageChainResourceStateSchema>;

/** Whether the loop check paused this chain: every later send in it is refused until a user's line starts a new one. */
export function chainPaused(chain: MessageChainResourceState): boolean {
  return chain.checks.some((check) => check.verdict === "no_progress");
}

/**
 * The chain rows, at `workforce/message-chains/*` in the user's scope: an
 * exchange runs across whatever flows its workers run on. Server-only.
 */
export const messageChainsCollection = defineResourceCollection({
  pattern: MESSAGE_CHAINS_PATTERN,
  scope: "user",
  flowIsolation: false,
  prefetchMode: "lazy",
  stateSchema: messageChainResourceStateSchema
});

/** The flow resources that install the log, the chain rows and the message boards. */
export const workerMessagesResources = {
  [WORKER_MESSAGES_RESOURCE]: workerMessagesCollection,
  [MESSAGE_CHAINS_RESOURCE]: messageChainsCollection,
  [MESSAGE_BOARDS_RESOURCE]: messageBoardsCollection
} as const;

/** The log, as the running block declared it. */
export function messageLogOf(ctx: BlockContext): ResourceCollectionRef<WorkerMessageResourceState> {
  return collectionAt<WorkerMessageResourceState>(
    ctx,
    WORKER_MESSAGES_RESOURCE,
    (accessor) => `The running flow doesn't declare the message log ("${accessor}"). Spread the session factory's \`resources\` into the flow.`
  );
}

/** Whether the running turn is on a message board, answering a message its sender waits on. */
export async function answersWaitedQuestion(ctx: BlockContext): Promise<boolean> {
  const heard = ctx.request?.state?.[RECEIVED_MESSAGE_ID_STATE];
  if (messageBoardOfState(ctx.session.state) === undefined || typeof heard !== "string") return false;
  return (await messageLogOf(ctx).getOptional(heard))?.state.deadlineAt !== undefined;
}

// FIX-3300; FIX-3589.
/**
 * Whether the running turn may put a question to another worker: not one on a pair's board, which
 * answers, nor one answering a waited question, and only on a host that can hold the wait.
 */
export async function offersQuestions(ctx: BlockContext): Promise<boolean> {
  return !onPairMessageBoard(ctx) && canHoldWait(ctx) && !(await answersWaitedQuestion(ctx));
}

/** The chain rows, as the running block declared them. */
export function messageChainsOf(ctx: BlockContext): ResourceCollectionRef<MessageChainResourceState> {
  return collectionAt<MessageChainResourceState>(
    ctx,
    MESSAGE_CHAINS_RESOURCE,
    (accessor) => `The running flow doesn't declare the message chains ("${accessor}"). Spread the session factory's \`resources\` into the flow.`
  );
}

/** A new message id. */
export function newMessageId(): string {
  return `msg_${globalThis.crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
}

// FIX-3318; FIX-3311.
/**
 * Message boards: one shared record of the messages between workers, which
 * each worker on it reads from its own side.
 *
 * A board is a small user-scoped record: its id, its workers, and the ids of
 * its latest messages (a window, the host's `messages.boardWindow`, 20 by
 * default). The messages themselves are the message log's rows, each carrying
 * the board's `messageBoardId` (D2): a message is stored once. A pair of
 * workers has one board, `pair:<a>:<b>` with the two ids sorted, created on
 * first use. A workgroup's board has N workers, fixed when the session that
 * opens it (a work item's orchestrator's) opens it: `workgroup:<that session's id>`
 * (`./workgroup`).
 *
 * Each of its workers has its own session on the board: a worker session whose
 * readonly `messageBoardId` names it, at the derived id for that worker and
 * board, opened by the message's dispatch. A turn there reads the window by
 * perspective ({@link messageBoardHistory}): its own messages as `assistant`,
 * everyone else's as `user`, named. The session keeps its tool calls and
 * reasoning to itself, and the user's list of conversations leaves it out.
 *
 * Who sent a message is the server's: the sending session's
 * read-only worker id, never a tool's input. A post from a worker that isn't
 * on the board is refused by name.
 */
import { updateStateWith } from "@flow-state-dev/core/helpers";
import { defineResourceCollection } from "@flow-state-dev/core/types";
import type { BlockContext, LLMMessage, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { z } from "zod";
import { collectionAt } from "@flow-state-dev/core/helpers";
import { criteriaState, deriveWorkerSessionId } from "../workers/derive-session-id";
import { MESSAGE_BOARD_STATE_KEY, TASK_FLOW_STATE_KEY, WORKER_ID_STATE_KEY } from "../workers/keys";
import { RECEIVED_MESSAGE_ID_STATE } from "./hop";
import type { MessageAddress, WorkerMessageResourceState } from "./log-row";

/** Where the boards live, one per board, at user scope. **Pinned**: persisted. */
const MESSAGE_BOARDS_PATTERN = "workforce/message-boards/*";

/** The accessor a flow declares the boards under. */
export const MESSAGE_BOARDS_RESOURCE = "workforceMessageBoards";

/** One board: its workers (`members`) and the ids of its latest messages, oldest first. Server-written. */
const messageBoardStateSchema = z.object({
  id: z.string().min(1),
  members: z.array(z.string().min(1)).min(2),
  window: z.array(z.string().min(1)).default([]),
  /** A workgroup's only: the open request that holds its start, the filing of its first task. */
  startedBy: z.string().min(1).optional()
});

type MessageBoardState = z.infer<typeof messageBoardStateSchema>;

/** The boards, at `workforce/message-boards/*` in the user's scope: a board runs across whatever flows its workers run on. Server-only. */
export const messageBoardsCollection = defineResourceCollection({
  pattern: MESSAGE_BOARDS_PATTERN,
  scope: "user",
  flowIsolation: false,
  prefetchMode: "lazy",
  stateSchema: messageBoardStateSchema
});

/** The boards, as the running block declared them. */
function messageBoardsOf(ctx: BlockContext): ResourceCollectionRef<MessageBoardState> {
  return collectionAt<MessageBoardState>(
    ctx,
    MESSAGE_BOARDS_RESOURCE,
    (accessor) => `The running flow doesn't declare the message boards ("${accessor}"). Spread the session factory's \`resources\` into the flow.`
  );
}

/**
 * The id of the board two workers share: the pair, sorted, so either side names the same one. Each id
 * is URI-encoded, so a `:` in a worker id can't make two pairs one board; plain ids read as they are.
 */
export function pairBoardId(a: string, b: string): string {
  const [first, second] = a < b ? [a, b] : [b, a];
  return `pair:${encodeURIComponent(first)}:${encodeURIComponent(second)}`;
}

/** The prefix of a workgroup's board id. */
const WORKGROUP_PREFIX = "workgroup:";

/** The id of the workgroup the session `sessionId` opens: one per session, so a repeat open reaches the same board. */
export function workgroupBoardId(sessionId: string): string {
  return `${WORKGROUP_PREFIX}${encodeURIComponent(sessionId)}`;
}

/** Whether `boardId` names a workgroup's board, not a pair's. */
export function isWorkgroupMessageBoard(boardId: string): boolean {
  return boardId.startsWith(WORKGROUP_PREFIX);
}

/** The board the session whose state is `state` is on, or `undefined` for a session on none. */
export function messageBoardOfState(state: unknown): string | undefined {
  const value = (state as Record<string, unknown> | undefined)?.[MESSAGE_BOARD_STATE_KEY];
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Whether the running session is a worker's session on a message board. */
export function onMessageBoard(ctx: Pick<BlockContext, "session">): boolean {
  return messageBoardOfState(ctx.session.state) !== undefined;
}

/** The workgroup board the running session is on, or `undefined` on a pair's board or none. */
export function workgroupOfSession(ctx: Pick<BlockContext, "session">): string | undefined {
  const board = messageBoardOfState(ctx.session.state);
  return board !== undefined && isWorkgroupMessageBoard(board) ? board : undefined;
}

/** Whether the running turn is on a pair's message board, where every turn answers and puts no question. */
export function onPairMessageBoard(ctx: Pick<BlockContext, "session">): boolean {
  return onMessageBoard(ctx) && workgroupOfSession(ctx) === undefined;
}

/** The workers on board `boardId`, or `undefined` for no board of the user's by that id. */
export async function messageBoardWorkers(ctx: BlockContext, boardId: string): Promise<readonly string[] | undefined> {
  return (await messageBoardsOf(ctx).getOptional(boardId))?.state.members;
}

/**
 * The workgroup board `id`, created with `members` the first time, or why it
 * can't be opened with them: who is in it is fixed when it opens, so a repeat
 * open naming others is refused.
 */
export async function openWorkgroupMessageBoard(
  ctx: BlockContext,
  id: string,
  members: readonly string[]
): Promise<{ readonly id: string } | { readonly error: string }> {
  const named = [...members].sort();
  const board = await messageBoardsOf(ctx).getOrCreate(id, { id, members: named, window: [] });
  const stored = [...board.state.members].sort();
  if (stored.length !== named.length || stored.some((worker, i) => worker !== named[i])) {
    return {
      error: `members_fixed: workgroup "${id}" was opened with ${stored.join(", ")}; who is in a workgroup is fixed when it opens. Nothing was changed.`
    };
  }
  return { id };
}

/**
 * Claim workgroup `id`'s start for `claim` (the open request's id): `true` when
 * this claim holds it now, `false` when another open does or did. Decided in
 * the store's version-fenced write, so of two opens at once one holds it.
 */
export async function claimWorkgroupStart(ctx: BlockContext, id: string, claim: string): Promise<boolean> {
  const ref = await messageBoardsOf(ctx).getOptional(id);
  if (ref === undefined) return false;
  // The updater re-runs on a conflict; the result is the run that was written.
  const held = await updateStateWith(ref, (board) => {
    const free = board.startedBy === undefined;
    return { state: free ? { ...board, startedBy: claim } : board, result: free || board.startedBy === claim };
  });
  return held === true;
}

/** Give workgroup `id`'s start back when `claim` holds it, so a later open files the first task. */
export async function releaseWorkgroupStart(ctx: BlockContext, id: string, claim: string): Promise<void> {
  const ref = await messageBoardsOf(ctx).getOptional(id);
  await ref?.updateState(({ startedBy, ...board }) => (startedBy === claim ? board : { ...board, ...(startedBy === undefined ? {} : { startedBy }) }));
}

/**
 * The pair's board, created on first use with the two as its workers, or why `a` can't post there:
 * a board under the pair's id whose workers aren't exactly the pair is someone else's.
 */
export async function openPairMessageBoard(ctx: BlockContext, a: string, b: string): Promise<{ readonly id: string } | { readonly error: string }> {
  const id = pairBoardId(a, b);
  const pair = [a, b].sort();
  const board = await messageBoardsOf(ctx).getOrCreate(id, { id, members: pair, window: [] });
  const stored = [...board.state.members].sort();
  if (stored.length !== pair.length || stored.some((worker, i) => worker !== pair[i])) {
    return { error: `not_a_member: message board "${id}" isn't "${a}" and "${b}"'s, so "${a}" can't post there. Nothing was sent.` };
  }
  return { id };
}

/** Why `sender` can't post on board `boardId`, or `undefined` when it can: it is on the board. */
export async function boardPostRefusal(ctx: BlockContext, boardId: string, sender: string): Promise<string | undefined> {
  const board = (await messageBoardsOf(ctx).getOptional(boardId))?.state;
  if (board === undefined) return `no_board: no message board "${boardId}" of yours. Nothing was sent.`;
  if (!board.members.includes(sender)) {
    return `not_a_member: "${sender}" isn't on message board "${boardId}", so it can't post there. Nothing was sent.`;
  }
  return undefined;
}

/** Append `messageId` to the board's window, keeping its latest `window`. Fenced by the store's version, so two posts at once both land. */
export async function postToBoard(ctx: BlockContext, boardId: string, messageId: string, window: number): Promise<void> {
  const ref = await messageBoardsOf(ctx).getOptional(boardId);
  if (ref === undefined) return;
  await ref.updateState((board) => (board.window.includes(messageId) ? board : { ...board, window: [...board.window, messageId].slice(-window) }));
}

/**
 * `worker`'s own session on board `boardId`: its derived id on `flow`, and the
 * state the dispatch opens it with when it isn't there yet.
 */
export async function boardSessionAddress(ctx: BlockContext, worker: string, flow: string, boardId: string): Promise<MessageAddress> {
  const identity = ctx.session.identity as { userId?: string; orgId?: string };
  if (identity.userId === undefined || identity.orgId === undefined) {
    throw new Error("A worker message needs a session that names its user and organization.");
  }
  const criteria = { worker, messageBoardId: boardId };
  return {
    sessionId: await deriveWorkerSessionId({ userId: identity.userId, orgId: identity.orgId, flow, criteria }),
    flow,
    state: boardSessionState(worker, flow, boardId)
  };
}

/**
 * The state `worker`'s session on board `boardId` is born with, whether a
 * message or a task opens it: its worker and board, and, on a workgroup's
 * board, where its workers' tasks run too, the flow it is handed tasks for.
 */
export function boardSessionState(worker: string, flow: string, boardId: string): Record<string, string> {
  return { ...criteriaState({ worker, messageBoardId: boardId }), ...(isWorkgroupMessageBoard(boardId) ? { [TASK_FLOW_STATE_KEY]: flow } : {}) };
}

/**
 * The board's window as `self` reads it: its own messages as `assistant`,
 * everyone else's as `user`, named. A message that was refused or never
 * delivered is left out, and so is `heard`, which the turn reads as its input.
 */
export function readBoardAs(self: string, messages: readonly WorkerMessageResourceState[], heard?: string): LLMMessage[] {
  return messages
    .filter((message) => message.id !== heard && message.status !== "refused" && message.status !== "undeliverable")
    .map((message): LLMMessage =>
      message.from === self ? { role: "assistant", content: message.text } : { role: "user", content: `From ${message.from}: ${message.text}` }
    );
}

/**
 * A turn's history in a worker's session on a message board: the board's
 * window by perspective ({@link readBoardAs}), never the session's own items.
 * `undefined` in any other session, where the turn reads its history as it
 * always has.
 *
 * @param log The message log, as the running block declared it.
 */
export async function messageBoardHistory(
  ctx: BlockContext,
  log: ResourceCollectionRef<WorkerMessageResourceState>
): Promise<LLMMessage[] | undefined> {
  const boardId = messageBoardOfState(ctx.session.state);
  const self = ctx.session.state?.[WORKER_ID_STATE_KEY];
  if (boardId === undefined || typeof self !== "string") return undefined;
  const board = (await messageBoardsOf(ctx).getOptional(boardId))?.state;
  // Only a worker on the board reads it, and only what was posted there.
  if (board === undefined || !board.members.includes(self)) return [];
  const messages = await Promise.all(board.window.map(async (id) => (await log.getOptional(id))?.state));
  const heard = ctx.request?.state?.[RECEIVED_MESSAGE_ID_STATE];
  return readBoardAs(
    self,
    messages.filter((message): message is WorkerMessageResourceState => message?.messageBoardId === boardId),
    typeof heard === "string" ? heard : undefined
  );
}

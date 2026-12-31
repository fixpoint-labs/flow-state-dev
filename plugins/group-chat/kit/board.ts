/**
 * A chat's message board. Teammates read the group's words from it, each as its own reader, and answer
 * on it, exactly as they do on every board Workforce opens for them.
 */
import { retryOnConflict } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerMessageResourceState } from "@flow-state-dev/workforce";
import { HOST, KIND } from "./names";

/** What starts the id of a board with more than two on it. */
const GROUP = "workgroup:";
export const boardOf = (chat: string): string => `${GROUP}${encodeURIComponent(chat)}`;
/** The chat a board belongs to, if it is a group's board. */
export const chatOf = (board: string): string | undefined => (board.startsWith(GROUP) ? decodeURIComponent(board.slice(GROUP.length)) : undefined);

type Board = { readonly id: string; readonly members: readonly string[]; readonly window: readonly string[] };
type Row = Pick<WorkerMessageResourceState, "text" | "from" | "to" | "toSession">;
type Kept<T> = { readonly state: T; updateState(change: (now: T) => T): Promise<unknown> };
type Resources = {
  workforceMessageBoards: { getOptional(id: string): Promise<Kept<Board> | undefined>; getOrCreate(id: string, board: Board): Promise<Kept<Board>>; delete(id: string): Promise<void> };
  workforceMessages: { getOptional(id: string): Promise<Kept<Row> | undefined>; getOrCreate(id: string, row: WorkerMessageResourceState): Promise<Kept<Row>> };
};
const of = (ctx: BlockContext) => ctx.resources as unknown as Resources;

/** Put `people` on the chat's board, opening it the first time. */
export async function seat(ctx: BlockContext, chat: string, people: readonly string[]): Promise<string> {
  const id = boardOf(chat);
  const members = [...people, HOST].sort();
  const board = await of(ctx).workforceMessageBoards.getOrCreate(id, { id, members, window: [] });
  if (board.state.members.join("\n") !== members.join("\n")) await retryOnConflict(() => board.updateState((now) => ({ ...now, members })));
  return id;
}

/** How many of the latest messages a board shows its readers: Workforce's own number. */
const SHOWN = 20;
/** Put what a teammate said on the chat's board, for the others to read. Workforce does so for a plain answer to a message, and then this changes nothing; not for the words a finished task brings, nor for an answer beside a message sent meanwhile. */
export async function post(ctx: BlockContext, chat: string, { id, by, text }: { id: string; by: string; text: string }): Promise<void> {
  const board = await of(ctx).workforceMessageBoards.getOptional(boardOf(chat));
  if (board === undefined || text === "") return;
  const [session, now] = [ctx.session.identity.id, Date.now()];
  await of(ctx).workforceMessages.getOrCreate(id, { id, from: by, to: HOST, text, messageBoardId: boardOf(chat), boardOnly: true, exchange: id, fromSession: session, fromFlow: KIND, toSession: session, toFlow: KIND, hop: 1, status: "delivered", deliveredAt: now, at: now });
  if (!board.state.window.includes(id)) await retryOnConflict(() => board.updateState((one) => (one.window.includes(id) ? one : { ...one, window: [...one.window, id].slice(-Math.max(SHOWN, one.window.length)) })));
}

/** Take messages off what the board shows its readers. The log keeps them. */
export async function hide(ctx: BlockContext, chat: string, messages: readonly string[]): Promise<void> {
  const board = await of(ctx).workforceMessageBoards.getOptional(boardOf(chat));
  if (board?.state.window.some((id) => messages.includes(id))) await retryOnConflict(() => board.updateState((now) => ({ ...now, window: now.window.filter((id) => !messages.includes(id)) })));
}

export const closeBoard = (ctx: BlockContext, chat: string): Promise<void> => of(ctx).workforceMessageBoards.delete(boardOf(chat));

/** A message as the log has it. */
export const messageOf = async (ctx: BlockContext, id: string): Promise<Row | undefined> => (await of(ctx).workforceMessages.getOptional(id))?.state;
/** What a teammate answered to a message, or nothing. */
export const answerTo = async (ctx: BlockContext, message: string): Promise<string> => (await messageOf(ctx, `${message}_answer`))?.text ?? "";

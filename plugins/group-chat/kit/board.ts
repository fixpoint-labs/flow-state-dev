/**
 * A chat's message board. Teammates read the group's words from it, each as its own reader, and answer
 * on it, exactly as they do on every board Workforce opens for them.
 */
import { retryOnConflict } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { HOST } from "./names";

/** What starts the id of a board with more than two on it. */
const GROUP = "workgroup:";
export const boardOf = (chat: string): string => `${GROUP}${encodeURIComponent(chat)}`;
/** The chat a board belongs to. */
export const chatOf = (board: string): string => decodeURIComponent(board.slice(GROUP.length));

type Board = { readonly id: string; readonly members: readonly string[]; readonly window: readonly string[] };
type Row = { readonly text: string; readonly toSession: string; readonly from: string };
type Kept<T> = { readonly state: T; updateState(change: (now: T) => T): Promise<unknown> };
type Resources = {
  workforceMessageBoards: { getOptional(id: string): Promise<Kept<Board> | undefined>; getOrCreate(id: string, board: Board): Promise<Kept<Board>>; delete(id: string): Promise<void> };
  workforceMessages: { getOptional(id: string): Promise<Kept<Row> | undefined> };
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

/**
 * A chat's message boards. Teammates read the group's words from one, each as its own reader, and
 * answer on it, exactly as they do on every board Workforce opens for them.
 *
 * A teammate has one conversation on a board. So a chat has a board for the first of each, and one
 * more for every copy, which the others are on too: a copy can write to them from there. What is said
 * in the chat goes on all of them.
 */
import { retryOnConflict } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { WorkerMessageResourceState } from "@flow-state-dev/workforce";
import { type Chat, type Line, tagOf, teammateOf, whoAt } from "../ui/rules";
import { HOST, KIND } from "./names";

/** What starts the id of a board with more than two on it. */
const GROUP = "workgroup:";
/** The board of the copy `tag`, or without one the board of the first of each. */
export const boardOf = (chat: string, tag = ""): string => `${GROUP}${encodeURIComponent(chat)}${tag === "" ? "" : `:${tag}`}`;
/** The chat and the copy a board belongs to, if it is a group's board. */
export function placeOf(board: string): { readonly chat: string; readonly tag: string } | undefined {
  if (!board.startsWith(GROUP)) return undefined;
  const [chat, tag = ""] = board.slice(GROUP.length).split(":");
  return { chat: decodeURIComponent(chat!), tag };
}
/** The copies among `ids` by their tags, and the first of each as one without. */
export const tagsOf = (ids: readonly string[]): readonly string[] => [...new Set(["", ...ids.map(tagOf)])];

type Board = { readonly id: string; readonly members: readonly string[]; readonly window: readonly string[] };
type Row = Pick<WorkerMessageResourceState, "text" | "from" | "to" | "toSession" | "deadlineAt">;
type Kept<T> = { readonly state: T; updateState(change: (now: T) => T): Promise<unknown> };
type Resources = {
  workforceMessageBoards: { getOptional(id: string): Promise<Kept<Board> | undefined>; getOrCreate(id: string, board: Board): Promise<Kept<Board>>; delete(id: string): Promise<void> };
  workforceMessages: { getOptional(id: string): Promise<Kept<Row> | undefined>; getOrCreate(id: string, row: WorkerMessageResourceState): Promise<Kept<Row>> };
};
const of = (ctx: BlockContext) => ctx.resources as unknown as Resources;

/** Put everyone on the chat's boards, opening those that aren't there. Answers with the tags of the ones it opened. */
export async function seat(ctx: BlockContext, chat: Chat): Promise<readonly string[]> {
  const members = [...new Set(chat.people.map(teammateOf)), HOST].sort();
  const opened: string[] = [];
  for (const tag of tagsOf(chat.people)) {
    const id = boardOf(chat.id, tag);
    if ((await of(ctx).workforceMessageBoards.getOptional(id)) === undefined) opened.push(tag);
    const board = await of(ctx).workforceMessageBoards.getOrCreate(id, { id, members, window: [] });
    if (board.state.members.join("\n") !== members.join("\n")) await retryOnConflict(() => board.updateState((now) => ({ ...now, members })));
  }
  return opened;
}

/** How many of the latest messages a board shows its readers: Workforce's own number. */
const SHOWN = 20;
const last = (window: readonly string[], row: string): readonly string[] => [...window.filter((id) => id !== row), row].slice(-Math.max(SHOWN, window.length));
/** A message as it stands on a board, sent from the conversation this runs in. */
function rowOf(ctx: BlockContext, id: string, messageBoardId: string, from: string, text: string): WorkerMessageResourceState {
  const [session, now] = [ctx.session.identity.id, Date.now()];
  return { id, from, to: HOST, text, messageBoardId, boardOnly: true, exchange: id, fromSession: session, fromFlow: KIND, toSession: session, toFlow: KIND, hop: 1, status: "delivered", deliveredAt: now, at: now };
}
/**
 * Put what was said on the chat's boards, or on those `only` names. On a board it stands under the
 * teammate's name where that teammate is the one who said it. Anywhere else the plugin's own teammate
 * passes it on, in the words `passed`: a copy reads whatever stands under its teammate's name as its own.
 * On the board `on`, Workforce has put a plain answer to a message already, and then this changes nothing.
 */
export async function post(ctx: BlockContext, chat: Chat, { id, by, text }: Line & { readonly id: string }, passed: string, on = "", only = tagsOf(chat.people)): Promise<void> {
  if (text === "") return;
  for (const tag of only) {
    const messageBoardId = boardOf(chat.id, tag);
    const board = await of(ctx).workforceMessageBoards.getOptional(messageBoardId);
    if (board === undefined) continue;
    const row = tag === on ? id : `${id}_on_${tag || "first"}`;
    const theirs = chat.people.includes(by) && whoAt(chat.people, teammateOf(by), tag) === by;
    await of(ctx).workforceMessages.getOrCreate(row, rowOf(ctx, row, messageBoardId, theirs ? teammateOf(by) : HOST, theirs ? text : passed));
    if (!board.state.window.includes(row)) await retryOnConflict(() => board.updateState((one) => (one.window.includes(row) ? one : { ...one, window: last(one.window, row) })));
  }
}

/** Keep one note on a board, as its latest message, for the turns this chat doesn't give: when a task ends, or another teammate writes. Empty takes it off. */
export async function note(ctx: BlockContext, chat: string, tag: string, text: string): Promise<void> {
  const id = `${boardOf(chat, tag)}_note`;
  if (text === "") return hide(ctx, chat, tag, id);
  const row = await of(ctx).workforceMessages.getOrCreate(id, rowOf(ctx, id, boardOf(chat, tag), HOST, text));
  if (row.state.text !== text) await retryOnConflict(() => row.updateState((now) => ({ ...now, text })));
  const board = await of(ctx).workforceMessageBoards.getOptional(boardOf(chat, tag));
  if (board !== undefined) await retryOnConflict(() => board.updateState((now) => ({ ...now, window: last(now.window, id) })));
}

/** Take a message off what its board shows its readers. The log keeps it. */
export async function hide(ctx: BlockContext, chat: string, tag: string, message: string): Promise<void> {
  const board = await of(ctx).workforceMessageBoards.getOptional(boardOf(chat, tag));
  if (board?.state.window.includes(message)) await retryOnConflict(() => board.updateState((now) => ({ ...now, window: now.window.filter((id) => id !== message) })));
}

/** Close a chat's boards, those of copies that left it too. */
export async function closeBoards(ctx: BlockContext, { id, people, setup }: Chat): Promise<void> {
  for (const tag of tagsOf([...people, ...Object.keys(setup)])) await of(ctx).workforceMessageBoards.delete(boardOf(id, tag));
}

/** A message as the log has it. */
export const messageOf = async (ctx: BlockContext, id: string): Promise<Row | undefined> => (await of(ctx).workforceMessages.getOptional(id))?.state;
/** What a teammate answered to a message, or nothing. */
export const answerTo = async (ctx: BlockContext, message: string): Promise<string> => (await messageOf(ctx, `${message}_answer`))?.text ?? "";

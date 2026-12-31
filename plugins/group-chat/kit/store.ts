/** Where chats are kept: one record each in the user's own scope. The words said are the chat's conversation, not this. */
import { defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { type Chat, Refused } from "../ui/rules";
import { chatSchema } from "./schema";

export const chatResources = {
  groupChats: defineResourceCollection({ pattern: "group-chats/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: chatSchema }),
} as const;

type Kept = { readonly state: Chat };
type Chats = {
  getOptional(id: string): Promise<Kept | undefined>;
  getOrCreate(id: string, chat: Chat): Promise<Kept>;
  list(): Promise<Kept[]>;
  delete(id: string): Promise<void>;
};
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const chatsOf = (ctx: BlockContext) => (ctx.resources as unknown as { groupChats: Chats }).groupChats;

export const readChats = async (ctx: BlockContext): Promise<readonly Chat[]> => (await chatsOf(ctx).list()).map(({ state }) => state);
export const readChat = async (ctx: BlockContext, id: string): Promise<Chat | undefined> => (await chatsOf(ctx).getOptional(id))?.state;
export const addChat = async (ctx: BlockContext, chat: Chat): Promise<Chat> => (await chatsOf(ctx).getOrCreate(chat.id, chat)).state;
export const dropChat = (ctx: BlockContext, id: string): Promise<void> => chatsOf(ctx).delete(id);

/** Change a chat as it is now, in one step, so an answer and the user's own line never lose each other. A `Refused` is thrown, and nothing is stored. */
export async function changeChat(ctx: BlockContext, id: string, change: (now: Chat) => Chat): Promise<Chat> {
  const kept = await chatsOf(ctx).getOptional(id);
  if (kept === undefined) throw new Refused("This group chat was deleted.");
  return (await retryOnConflict(() =>
    updateStateWith(kept as never, (now: Chat) => {
      const state = change(now);
      return { state, result: state } as never;
    }),
  )) as Chat;
}

/** Run `make`; a refusal comes back in words instead of failing the request. */
export async function told(make: () => Promise<unknown>): Promise<{ refused?: string }> {
  try {
    await make();
    return {};
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { refused: error.message };
  }
}

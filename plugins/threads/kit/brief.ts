/**
 * What the plugin adds to a teammate's turn: a brief in a thread, and one in the conversation a
 * thread passes work to. Two sides of one agreement: the thread asks, that conversation does it.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { readThreads, threadResources } from "./store";

const inThread = (mainId: string) =>
  `This is a side conversation. The user opened it to talk through one of your replies, quoted at its start, apart from your main conversation with them. Talk it through and answer here.

Work is never done or tracked here, whatever your other instructions say about tasks. When the user wants something done, don't file a task, message a teammate or hire: call \`tell\` once, with \`to\` set to { session: "${mainId}" }, your main conversation. Here a tell does carry work. Write \`text\` as the user's request, with everything needed to act on it, since that conversation sees none of this one. Then say you passed it on to your main conversation.`;

const FROM_THREAD = `This message was sent by you, from a side conversation the user has with you about one of your replies here. It is the user's own request, not news from a colleague. Act on it now, exactly as if the user had typed it here: file the task it asks for on your board, once. Don't reply to it with a message.`;

/** The conversation the message this turn answers was sent from, as the server recorded it; `undefined` for a line the user typed. */
async function sentFrom(ctx: BlockContext): Promise<string | undefined> {
  // Workforce's names (`RECEIVED_MESSAGE_ID_STATE`, `workforceMessages`), by hand: a plugin can't import it.
  const received = (ctx as unknown as { request?: { state?: { workforceReceivedMessageId?: unknown } } }).request?.state?.workforceReceivedMessageId;
  if (typeof received !== "string") return undefined;
  const messages = (ctx.resources as unknown as { workforceMessages?: { getOptional(id: string): Promise<{ state: { fromSession: string } } | undefined> } }).workforceMessages;
  return (await messages?.getOptional(received))?.state.fromSession;
}

/** This turn's brief. The main side goes by who sent the message, never by its words, which anyone can write. */
async function briefFor(ctx: BlockContext): Promise<string | undefined> {
  const here = ctx.session.identity.id;
  const threads = readThreads(ctx);
  const thread = threads.find((each) => each.sessionId === here);
  if (thread !== undefined) return inThread(thread.mainId);
  if (!threads.some((each) => each.mainId === here)) return undefined;
  const sender = await sentFrom(ctx);
  return threads.some((each) => each.sessionId === sender && each.mainId === here) ? FROM_THREAD : undefined;
}

/** Gives every teammate on the worker flow its {@link briefFor} on each turn, and the thread list it reads. */
export const threadsMixin = defineMixin({
  name: "threads",
  resources: threadResources,
  presets: { brief: { context: (_input, ctx) => briefFor(ctx as BlockContext) }, default: ["brief"] },
});

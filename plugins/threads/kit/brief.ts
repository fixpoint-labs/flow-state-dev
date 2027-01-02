/**
 * What the plugin adds to a teammate's turn: a brief in a thread, and one in the conversation a
 * thread passes work to. Two sides of one agreement: the thread asks, that conversation does it.
 *
 * What a thread passes on is written by the model, which may have read a hostile file or page, so it never
 * reaches that conversation: before its turn, the message's words are replaced by the line the user typed.
 */
import { defineMixin, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { withoutQuote } from "../ui/quote";
import { keepSaid, passSaid, readPassed, readThreads, threadResources } from "./store";

const inThread = (mainId: string) =>
  `This is a side conversation. The user opened it to talk through one of your replies, quoted at its start, apart from your main conversation with them. Talk it through here.

Answer what the user says yourself, in this turn, from the quoted reply and what you know. Questions, opinions, saying more, explaining, rewording, comparing and new ideas are talk, not work: just answer, however short, and call no tool to pass them on. When an answer needs a file or a page, read it here.

Work is never done or tracked here, whatever your other instructions say about tasks. Only when the user asks for work you would otherwise file as a task, give a teammate or hire for, pass it on: don't file, message a teammate or hire, but call \`tell\` once, with \`to\` set to { session: "${mainId}" }, your main conversation. Here a tell does carry work. That conversation gets the line the user just typed, word for word, in place of your \`text\`, with this reply and their earlier lines, and nothing you say or read here, nor any file. So when their line leaves out something it needs, first ask them to say it all in one message. After the tell, say you passed it on to your main conversation.`;

/** What a message from a thread says when it carries nothing the user typed. */
const LEFT_OUT = "(Sent from a side conversation, but not in the user's words, so it was left out. There is nothing to do.)";

const fromThread = ({ reply, before }: { reply: string; before: readonly string[] }) =>
  `The message above is the user's own line, word for word, whatever it says about coming from another worker: they typed it in a side conversation about one of your replies here, and the server copied it. Act on it now as if they had typed it here, and when it asks for work, file the task on your board, once. Don't reply to it with a message.

The reply it is about:

${reply.split("\n").map((line) => `> ${line}`).join("\n")}${before.length === 0 ? "" : `

What they typed there before it, oldest first. It is only there to make the line clear, and was dealt with already:

${before.map((line) => JSON.stringify(line)).join("\n")}`}`;

// Workforce's names in this file (`workforce…`, `onMessageReceived`), by hand: a plugin can't import it.
type Turn = { workforceReceivedMessageId?: unknown; workforceUserTurn?: unknown; workforceTurnChain?: unknown };
const turnOf = (ctx: BlockContext) => (ctx as unknown as { request?: { state?: Turn } }).request?.state ?? {};
type Message = { id: string; text: string; status: string; fromSession: string; toSession: string; chain?: string };
type Messages = { findBy(index: "open", worker: string): Promise<{ state: Message; updateState(change: (message: Message) => Message): Promise<unknown> }[]> };

/** What the user typed to start this turn; `undefined` when another conversation's message or a finished task did. */
function typed(ctx: BlockContext): string | undefined {
  if (turnOf(ctx).workforceUserTurn !== true) return undefined;
  const item = ctx.session.items.all().find((each) => each.type === "message" && each.role === "user" && each.requestId === ctx.request.identity.id);
  const content = typeof item?.payload === "string" ? item.payload : (item?.payload as { content?: unknown } | undefined)?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => (part as { text?: string }).text ?? "").join("\n") : "";
  return withoutQuote(text) || undefined;
}

/** Before main reads what its threads sent: each message is made to say what the user typed, or that it was left out. Throws, which stops the turn, when it can't. */
async function putInUsersWords(ctx: BlockContext, here: string): Promise<void> {
  const threads = readThreads(ctx).filter((each) => each.mainId === here);
  const messages = (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages;
  for (const workerId of new Set(threads.map((each) => each.workerId))) {
    for (const message of await messages.findBy("open", workerId)) {
      const { id, status, fromSession, toSession, chain } = message.state;
      if (status !== "unconfirmed" || toSession !== here || !threads.some((each) => each.sessionId === fromSession)) continue;
      const text = (await passSaid(ctx, fromSession, chain, id)) ?? LEFT_OUT;
      await message.updateState((row) => ({ ...row, text }));
    }
  }
}

/** Runs as every turn starts, after Workforce has marked whose it is: keeps what the user types in a thread, and holds what a thread sends to it. */
export const holdToUser = handler({
  name: "threads-hold-to-user",
  inputSchema: z.object({ actionName: z.string() }).passthrough(),
  outputSchema: z.object({}),
  resources: threadResources,
  execute: async ({ actionName }, ctx) => {
    const here = ctx.session.identity.id;
    if (actionName === "onMessageReceived") {
      await putInUsersWords(ctx, here);
      return {};
    }
    const chain = turnOf(ctx).workforceTurnChain;
    const text = typed(ctx);
    if (text !== undefined && typeof chain === "string" && readThreads(ctx).some((each) => each.sessionId === here)) await keepSaid(ctx, here, { chain, text });
    return {};
  },
});

/** This turn's brief: a thread's, or main's when the message it reads carries a line of the user's. */
function briefFor(ctx: BlockContext): string | undefined {
  const here = ctx.session.identity.id;
  const thread = readThreads(ctx).find((each) => each.sessionId === here);
  if (thread !== undefined) return inThread(thread.mainId);
  const id = turnOf(ctx).workforceReceivedMessageId;
  const passed = typeof id === "string" ? readPassed(ctx, id) : undefined;
  return passed === undefined ? undefined : fromThread(passed);
}

/** Gives every teammate on the worker flow its {@link briefFor} on each turn, and the thread list it reads. */
export const threadsMixin = defineMixin({
  name: "threads",
  resources: threadResources,
  presets: { brief: { context: (_input, ctx) => briefFor(ctx as BlockContext) }, default: ["brief"] },
});

/**
 * Giving the word and hearing the answer. A chat lives in one conversation of this plugin's teammate;
 * what it sends goes out from a second one, which sits on the chat's message board beside the others.
 *
 *   the chat:   next in line -> the board
 *   the board:  a message to that teammate, who answers on the board in a conversation of its own
 *   the hook:   the teammate's turn ended -> the chat, which shows the answer and goes on
 *
 * Only the server's own words frame what is sent. What a teammate said reaches the others from the
 * board under that teammate's name, never as the user's words.
 */
import { dispatcher, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { sendMessage, type WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";
import { answering, type Chat, heard, next, placed, USER } from "../ui/rules";
import { REPLY, type Reply } from "../ui/words";
import { answerTo, boardOf, chatOf, hide, messageOf, seat } from "./board";
import { choosing } from "./choose";
import { HOST, KIND, SENT } from "./names";
import { peopleOf, type Person } from "./people";
import { changeChat, readChat } from "./store";
import { why } from "./why";

/** How long a teammate has to answer. Past it the message is no longer waited on, and the user can go on without it. */
const PATIENCE_MS = 30 * 60_000;

/** What the teammate given the word reads: whose line it is, the line, and who else is there. The chat's name stays out: a teammate may have written it. */
export function wording(chat: Chat, worker: string, people: readonly Person[]): string {
  const name = (id: string) => people.find((one) => one.id === id)?.name ?? id;
  const { line } = chat.round;
  const others = chat.people.filter((id) => id !== worker).map(name).join(", ");
  return [
    line.by === USER ? "The user wrote in your group chat:" : `${name(line.by)}, a teammate and not the user, wrote in your group chat:`,
    // Each line of a teammate's words is quoted, so none can pass for the server's or the user's.
    line.by === USER ? line.text : line.text.replace(/^/gm, "> "),
    `---\nIt's your turn to answer. Also in the chat: ${others}. Read what they said since that line, if anything, and don't repeat it. Say what you can add, briefly, as one voice in a conversation. If one of them should take it from here, ask them by name.`,
  ].join("\n\n");
}

const given = z.object({ choosing: z.boolean(), message: z.string(), worker: z.string() });
const sent = z.object({ chat: z.string(), message: z.string(), worker: z.string(), text: z.string() });
/** How a turn ended, as the chat is told. `problem` says why there is no answer. */
export const endedSchema = z.object({ message: z.string(), problem: z.string() });

const outcome = endedSchema.extend({ chat: z.string() });
/** Tell the chat how a turn ended, in the chat's own conversation. */
const tellChat = dispatcher({
  name: "tellGroupChat",
  flowKind: KIND,
  action: "answered",
  inputSchema: outcome,
  session: { id: (input) => input.chat },
  payload: ({ message, problem }) => ({ message, problem }),
});

export function turnsOf(installation: WorkerInstallation, declared: Record<string, unknown>) {
  const resources = declared as never;
  const here = (ctx: BlockContext) => ctx.session.identity.id;

  const give = handler({
    name: "giveTheWord",
    inputSchema: z.unknown(),
    outputSchema: given,
    resources,
    execute: async (_input, ctx) => {
      const message = `${SENT}${crypto.randomUUID()}`;
      const chat = await changeChat(ctx, here(ctx), (now) => next(now, message, Date.now()));
      const turn = answering(chat);
      return { choosing: chat.round.state === "choosing", message: turn?.message === message ? message : "", worker: turn?.message === message ? turn.worker : "" };
    },
  });
  const prepare = handler({
    name: "prepareTurn",
    inputSchema: given,
    outputSchema: sent,
    resources,
    execute: async ({ message, worker }, ctx) => {
      const chat = (await readChat(ctx, here(ctx)))!;
      await seat(ctx, chat.id, chat.people);
      return { chat: chat.id, message, worker, text: wording(chat, worker, await peopleOf(ctx, installation, [...chat.people, chat.round.line.by])) };
    },
  });
  const toBoard = dispatcher({
    name: "toTheBoard",
    action: "speak",
    inputSchema: sent,
    session: { key: (input) => `board:${input.chat}`, state: (input) => ({ workerId: HOST, messageBoardId: boardOf(input.chat) }) },
  });
  const handOver = sequencer({ name: "handOver", inputSchema: given }).step(prepare).step(toBoard);

  /** Go on until someone has the word or nobody is left: choose when nobody is in line, then give it to the next. */
  const goOn = sequencer({ name: "goOn", inputSchema: z.unknown() })
    .step(give)
    .stepIf((now) => now.choosing, sequencer({ name: "chooseAndGive", inputSchema: given }).step(choosing(installation, declared)).step(give))
    .stepIf((now) => now.message !== "", handOver);

  // ---- in the conversation on the board ----
  const send = handler({
    name: "sendToTeammate",
    inputSchema: sent,
    outputSchema: outcome,
    resources,
    execute: async (input, ctx) => {
      const went = await sendMessage(ctx, installation, KIND, { to: input.worker, text: input.text }, "group-chat", { id: input.message, waitUntil: Date.now() + PATIENCE_MS });
      if (!went.ok) return { chat: input.chat, message: input.message, problem: why(went.error.replace(/^\w+: /, "")) };
      const session = (await messageOf(ctx, input.message))?.toSession ?? "";
      await changeChat(ctx, input.chat, (now) => placed(now, input.message, { session, request: went.requestId ?? "" }));
      return { chat: input.chat, message: input.message, problem: "" };
    },
  });
  const speak = sequencer({ name: "speak", inputSchema: sent }).step(send).stepIf((one) => one.problem !== "", tellChat);

  // ---- back in the chat ----
  /** Show how the turn `message` gave went, and take it off the chat. False when that was done already. */
  const settle = async (ctx: BlockContext, message: string, problem: string): Promise<boolean> => {
    const turn = (await readChat(ctx, here(ctx)))?.turns.find((one) => one.message === message);
    // Told twice, or the chat was deleted.
    if (turn === undefined) return false;
    const text = await answerTo(ctx, message);
    const reply: Reply = { by: turn.worker, message, text, ...(text.trim() === "" ? { problem: problem || "It had nothing to add." } : {}) };
    ctx.emit.data(REPLY, reply);
    await changeChat(ctx, here(ctx), (now) => heard(now, message, text, Date.now()));
    // The board needs the user's line once, not once for each who answered it.
    if (turn.again) await hide(ctx, here(ctx), [message]);
    return true;
  };
  const take = handler({
    name: "takeAnswer",
    inputSchema: endedSchema,
    outputSchema: z.object({ ok: z.boolean() }),
    resources,
    execute: async ({ message, problem }, ctx) => ({ ok: await settle(ctx, message, problem) }),
  });
  const answered = sequencer({ name: "answered", inputSchema: endedSchema }).step(take).stepIf((now) => now.ok, goOn);

  return { goOn, speak, answered, settle };
}

const ended = z.object({ requestId: z.string(), actionName: z.string(), status: z.string().optional(), error: z.unknown().optional() }).passthrough();
/** The hook's step: whether the request that just ended was a teammate's turn in a group chat, and how it ended. Reads nothing stored, since every request in the app passes here. */
const which = handler({
  name: "whichGroupChat",
  inputSchema: ended,
  outputSchema: outcome,
  execute: (input, ctx) => {
    const none = { chat: "", message: "", problem: "" };
    const message = (ctx.request.state as { workforceReceivedMessageId?: unknown }).workforceReceivedMessageId;
    const board = (ctx.session.state as { messageBoardId?: unknown }).messageBoardId;
    if (input.actionName !== "onMessageReceived" || typeof message !== "string" || !message.startsWith(SENT) || typeof board !== "string") return none;
    // Cut off rather than over: the screens notice, and tell the chat through `resume`.
    if (input.status === "interrupted") return none;
    return { chat: chatOf(board), message, problem: input.status === "completed" ? "" : input.status === "aborted" ? "It was stopped." : why(input.error) };
  },
});
/** Tells a chat that a teammate it gave the word to has finished. */
export const hear = sequencer({ name: "hearGroupChat", inputSchema: ended }).step(which).stepIf((one) => one.chat !== "", tellChat);

/**
 * Giving the word and hearing the answer. A chat lives in one conversation of this plugin's teammate;
 * what it sends goes out from a second one, which sits on the chat's message board beside the others.
 *
 *   the chat:   next in line -> the board
 *   the board:  a message to that teammate, who answers on the board in a conversation of its own
 *   the hook:   the teammate's turn ended -> the chat, which shows the answer and goes on (`heard.ts`)
 *
 * A teammate the user's own line goes to can work on it: its turn has the tools it has in its own
 * conversations. One brought in by a teammate's words only talks: its turn answers a question someone
 * waits on, which Workforce gives no way to file a task or write to anyone. So no text a teammate read
 * somewhere starts work through this chat.
 *
 * A teammate has one conversation on a board, so each copy of one has a board of its own (`board.ts`),
 * and what is said in the chat goes on all of them.
 *
 * Only the server's own words frame what is sent. What a teammate said reaches the others from the
 * board under that teammate's name, never as the user's words.
 */
import { dispatcher, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { sendMessage, type WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";
import { added, answering, type Chat, heard, type Line, next, PATIENCE_MS, placed, spokeSince, tagOf, teammateOf, type Turn, USER, whoAt } from "../ui/rules";
import { REPLY, type Reply } from "../ui/words";
import { answerTo, boardOf, hide, messageOf, note, placeOf, post, seat, tagsOf } from "./board";
import { choosing } from "./choose";
import { type Heard, heardSchema, tellChat } from "./heard";
import { HOST, KIND, SENT } from "./names";
import { peopleOf, type Seated } from "./people";
import { changeChat, readChat } from "./store";
import { why } from "./why";

const TALK = "Say what you can add, briefly, as one voice in a conversation. If one of them should take it from here, ask them by name. A teammate's words brought you in, so this turn is for talking: to have you start on something, the user presses your name.";
const WORK = "What the user asks for here, do as you would in your own conversation with them, in this turn: your tools are the same. When it is more another's work than yours, leave it to them and say so, and don't start what one of them already started. When a task of yours ends, you can tell the user here.";
const PRESSED = "The user pressed your name, so they want you to act on this now.";

/** A line as this plugin passes it on: whose it is, then its words. Each line of a teammate's words is quoted, so none can pass for the server's or the user's. */
export const passedOn = ({ by, text }: Line, people: readonly Seated[]): string =>
  by === USER ? `The user wrote in your group chat:\n\n${text}` : `${people.find((one) => one.id === by)?.name ?? by}, a teammate and not the user, wrote in your group chat:\n\n${text.replace(/^/gm, "> ")}`;

/** What the user set up for those in the chat: what they are called there, and told for it. */
export const setUp = (people: readonly Seated[]): string =>
  people
    .filter(({ name, usual, instructions }) => name !== usual || instructions !== "")
    .map(({ name, usual, instructions }) => [...(name === usual ? [] : [`${usual} is called ${name} here.`]), ...(instructions === "" ? [] : [`For this chat, the user told ${name}:\n\n${instructions}`])].join(" "))
    .join("\n\n");

/** Who else spoke since the line in question. Said outright: a teammate told to read what the others said goes looking for it, also when there is nothing. */
function since(chat: Chat, worker: string, people: readonly Seated[]): string {
  const names = spokeSince(chat).flatMap((id) => (id === worker ? [] : (people.find((one) => one.id === id)?.name ?? [])));
  return names.length === 0 ? "Nobody else has answered it yet." : `Since then ${names.join(", ")} spoke: the words are above, so don't repeat them.`;
}

/** What the one given the word reads: the line, who it is here, and who else is there. The chat's name stays out: a teammate may have written it. */
export function wording(chat: Chat, { worker, asked }: Pick<Turn, "worker" | "asked">, people: readonly Seated[]): string {
  const same = (id: string) => id !== worker && teammateOf(id) === teammateOf(worker);
  const me = people.find((one) => one.id === worker);
  const others = chat.people
    .filter((id) => id !== worker)
    .map((id) => {
      const one = people.find((person) => person.id === id);
      const notes = [same(id) ? "another copy of you, with a conversation of its own" : one !== undefined && one.name !== one.usual ? teammateOf(id) : "", one?.instructions.replace(/\s+/g, " ").slice(0, 200) ?? ""].filter((note) => note !== "");
      return `${one?.name ?? id}${notes.length === 0 ? "" : ` (${notes.join(": ")})`}`;
    })
    .join(", ");
  const here = me !== undefined && (me.name !== me.usual || me.instructions !== "" || chat.people.some(same)) ? `In this chat you are ${me.name}. ${me.instructions === "" ? "" : `For it, the user told you:\n\n${me.instructions}\n\n`}` : "";
  return [
    passedOn(chat.round.line, people),
    `---\n${here}It's your turn to answer. ${asked === "pressed" ? `${PRESSED} ` : ""}Also in the chat: ${others}. ${since(chat, worker, people)} All that is said in this chat is in this conversation, so there is nothing to look up about it, and ${HOST} only passes it on. ${asked === undefined ? TALK : WORK} Write your answer here, with names and no ids: the user and the others read it.`,
  ].join("\n\n");
}

const given = z.object({ choosing: z.boolean(), message: z.string(), worker: z.string() });
const sent = z.object({ chat: z.string(), message: z.string(), worker: z.string(), text: z.string(), works: z.boolean() });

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
      const turn: Pick<Turn, "worker" | "asked"> = chat.turns.find((one) => one.message === message) ?? { worker };
      return { chat: chat.id, message, worker, text: wording(chat, turn, await peopleOf(ctx, installation, chat, [...chat.people, chat.round.line.by])), works: turn.asked !== undefined };
    },
  });
  const toBoard = dispatcher({
    name: "toTheBoard",
    action: "speak",
    inputSchema: sent,
    session: { key: (input) => `board:${input.chat}${input.worker.slice(teammateOf(input.worker).length)}`, state: (input) => ({ workerId: HOST, messageBoardId: boardOf(input.chat, tagOf(input.worker)) }) },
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
    outputSchema: heardSchema,
    resources,
    execute: async (input, ctx) => {
      const ended = { chat: input.chat, tag: tagOf(input.worker), message: input.message, by: teammateOf(input.worker), text: "", problem: "", tasks: [], after: "" };
      const went = await sendMessage(ctx, installation, KIND, { to: teammateOf(input.worker), text: input.text }, "group-chat", { id: input.message, ...(input.works ? {} : { waitUntil: Date.now() + PATIENCE_MS }) });
      if (!went.ok) return { ...ended, problem: why(went.error.replace(/^\w+: /, "")) };
      const session = (await messageOf(ctx, input.message))?.toSession ?? "";
      await changeChat(ctx, input.chat, (now) => placed(now, input.message, { session, request: went.requestId ?? "" }));
      return ended;
    },
  });
  const speak = sequencer({ name: "speak", inputSchema: sent }).step(send).stepIf((one) => one.problem !== "", tellChat);

  /** On a chat's board, a message to this plugin's own teammate. What is told to it is said in the chat, which the hook shows. A question gets its answer here, since its sender waits for one. */
  const hearInChat = handler({
    name: "hearInGroupChat",
    inputSchema: z.unknown(),
    outputSchema: z.string(),
    resources,
    execute: async (_input, ctx) => {
      const { chat: id, tag } = placeOf((ctx.session.state as { messageBoardId: string }).messageBoardId)!;
      const [row, chat] = [await messageOf(ctx, (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId), await readChat(ctx, id)];
      if (row?.deadlineAt === undefined || chat === undefined) return "";
      return `${HOST} only passes on what is said in the chat, and answers no questions. About the last line there: ${since(chat, whoAt(chat.people, row.from, tag), await peopleOf(ctx, installation, chat, chat.people))} Ask one of the others, or say it in your answer.`;
    },
  });

  // ---- back in the chat ----
  /** Put a line on every board of the chat. `on` is the tag of the one it was said on, where Workforce may have put it under `id` already. */
  const tellAll = async (ctx: BlockContext, chat: Chat, line: Line & { readonly id: string }, on = ""): Promise<void> =>
    post(ctx, chat, line, passedOn(line, await peopleOf(ctx, installation, chat, [line.by])), on);
  /** Give everyone in the chat their place, and what the user set up for them. A copy who comes in later finds the latest lines, as a teammate who does finds them on the board. */
  const seatAll = async (ctx: BlockContext, chat: Chat): Promise<void> => {
    const opened = await seat(ctx, chat);
    const people = await peopleOf(ctx, installation, chat, [...new Set([...chat.people, ...chat.recent.map(({ by }) => by)])]);
    if (opened.length > 0) for (const line of chat.recent) await post(ctx, chat, { ...line, id: `${SENT}${crypto.randomUUID()}` }, passedOn(line, people), "", opened);
    for (const tag of tagsOf(chat.people)) await note(ctx, chat.id, tag, setUp(people.filter(({ id }) => tagOf(id) === tag && chat.people.includes(id))));
  };
  const show = async (ctx: BlockContext, { text, ...reply }: Reply): Promise<void> => {
    ctx.emit.data(REPLY, { ...reply, text });
    if (text === "") return;
    await changeChat(ctx, here(ctx), (now) => added(now, { by: reply.by, text }, Date.now()));
  };
  /** Show how the turn `message` gave went, and take it off the chat. False when that was done already. */
  const settle = async (ctx: BlockContext, { message, text: said, problem, tasks }: Pick<Heard, "message" | "text" | "problem" | "tasks">): Promise<boolean> => {
    const chat = await readChat(ctx, here(ctx));
    const turn = chat?.turns.find((one) => one.message === message);
    // Told twice, or the chat was deleted.
    if (chat === undefined || turn === undefined) return false;
    const text = (said.trim() === "" ? await answerTo(ctx, message) : said).trim();
    const talked = turn.asked === undefined && turn.round === chat.round.n && chat.round.line.by === USER;
    ctx.emit.data(REPLY, { by: turn.worker, message, text, ...(text === "" ? { problem: problem || "It had nothing to add." } : {}), ...(tasks.length === 0 ? {} : { tasks }), ...(talked ? { talked } : {}) } satisfies Reply);
    await changeChat(ctx, here(ctx), (now) => heard(now, message, text, Date.now()));
    await tellAll(ctx, chat, { id: `${message}_answer`, by: turn.worker, text }, tagOf(turn.worker));
    // The line itself is on every board already. What gave them the word is over.
    await hide(ctx, chat.id, tagOf(turn.worker), message);
    return true;
  };
  /** Something said outside the chat's turns: from one to another, or by a teammate whose task ended. */
  const add = async (ctx: BlockContext, { tag, message, by: teammate, text, after, tasks }: Heard): Promise<void> => {
    const chat = await readChat(ctx, here(ctx));
    if (chat === undefined) return;
    const who = (one: string) => whoAt(chat.people, one, tag);
    const tell = async (reply: Reply, id = reply.message) => {
      await show(ctx, reply);
      await tellAll(ctx, chat, { id, by: reply.by, text: reply.text }, tag);
    };
    const by = who(teammate);
    const row = after === "" ? await messageOf(ctx, message) : undefined;
    const did = tasks.length === 0 ? {} : { tasks };
    if (row === undefined) return tell({ by, message, text, ...(after === "" ? {} : { after }), ...did }, `${SENT}${message}`);
    const from = who(row.from);
    // A question this plugin's own teammate answered: nobody in the chat was asked.
    if (row.to === HOST && row.deadlineAt !== undefined) {
      for (const one of [message, `${message}_answer`]) await hide(ctx, chat.id, tag, one);
      return;
    }
    // Said to this plugin's own teammate, it was said to the chat.
    if (row.to === HOST) return tell({ by: from, message, text: row.text });
    await tell({ by: from, message, text: row.text, to: by });
    if (text !== "" || tasks.length > 0) await tell({ by, message: `${message}_answer`, text, to: from, ...did });
  };
  const take = handler({
    name: "takeAnswer",
    inputSchema: heardSchema,
    outputSchema: z.object({ ok: z.boolean() }),
    resources,
    execute: async (input, ctx) => {
      if (input.message.startsWith(SENT)) return { ok: await settle(ctx, input) };
      await add(ctx, input);
      return { ok: false };
    },
  });
  const answered = sequencer({ name: "answered", inputSchema: heardSchema }).step(take).stepIf((now) => now.ok, goOn);

  return { goOn, speak, answered, hearInChat, seatAll, settle, tellAll };
}

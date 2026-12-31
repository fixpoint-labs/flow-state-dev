/**
 * The Group Chat flow. One chat is one conversation on it: `respond` takes the user's line, the
 * choice of who answers follows, and those chosen speak one after another on the chat's message board.
 */
import { defineView, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { workerConfigSchema, workerFlow, workerMessagesResources } from "@flow-state-dev/workforce";
import { z } from "zod";
import { answering, ask, begin, calledIn, checkPeople, goOn as carryOn, isNew, PATIENCE_MS, rename, say, setPeople, stop, USER } from "../ui/rules";
import { OPENED } from "../ui/words";
import { chatOf, closeBoard, seat } from "./board";
import { chosen } from "./choose";
import { asTask, asMessage, openedSchema, openFor } from "./intake";
import { KIND } from "./names";
import { checkReachable, peopleOf } from "./people";
import { chatSchema, people, toldSchema } from "./schema";
import { addChat, changeChat, chatResources, dropChat, readChat, readChats, told } from "./store";
import { heardSchema } from "./heard";
import { turnsOf } from "./turns";

const line = z.object({ message: z.string() });
const nothing = z.object({});
const lostInput = z.object({ lost: z.array(z.string()).max(50) });
const went = toldSchema.extend({ go: z.boolean() });

export const groupChat = workerFlow((installation) => {
  const resources = { ...installation.resources, ...workerMessagesResources, ...chatResources };
  const { goOn, speak, answered, settle } = turnsOf(installation, resources);
  const here = (ctx: BlockContext) => ctx.session.identity.id;
  /** One change to the chat this conversation is. */
  const change = <S extends z.ZodTypeAny>(name: string, inputSchema: S, make: (input: z.infer<S>, ctx: BlockContext) => Promise<unknown>) =>
    handler({ name, inputSchema, outputSchema: toldSchema, resources: resources as never, execute: (input, ctx) => told(() => make(input as z.infer<S>, ctx)) });
  /** A change the chat goes on from. */
  const step = <S extends z.ZodTypeAny>(name: string, inputSchema: S, make: (input: z.infer<S>, ctx: BlockContext) => Promise<unknown>) =>
    sequencer({ name, inputSchema })
      .step(handler({ name: `${name}Now`, inputSchema, outputSchema: went, resources: resources as never, execute: async (input, ctx) => {
        const { refused } = await told(() => make(input as z.infer<S>, ctx));
        return { go: refused === undefined, ...(refused === undefined ? {} : { refused }) };
      } }))
      .tapIf((now) => now.go, goOn);

  /** A new line, from the user or a teammate: whoever it names with @ answers it, and else that is chosen next. */
  const take = async (ctx: BlockContext, by: string, text: string): Promise<void> => {
    const chat = await changeChat(ctx, here(ctx), (now) => say(now, { by, text }, Date.now()));
    const called = calledIn(text, await peopleOf(ctx, installation, chat.people));
    if (called.length > 0) await chosen(ctx, chat.round.n, true, { people: called.map((one) => ({ id: one, why: "" })), named: true });
  };

  const openInput = z.object({ title: z.string().max(200).default(""), people });
  const open = change("openGroupChat", openInput, async (input, ctx) => {
    const list = checkPeople(input.people);
    await checkReachable(ctx, installation, list);
    await addChat(ctx, begin({ id: here(ctx), title: input.title, people: list, by: USER }, Date.now()));
  });
  const beginFor = step("beginGroupChat", openedSchema, async (input, ctx) => {
    await addChat(ctx, begin({ id: here(ctx), title: input.title, people: input.people, by: input.by }, Date.now()));
    if ((await readChat(ctx, here(ctx)))!.round.n > 0) return; // A task taken up again after a restart.
    ctx.emit.data(OPENED, { by: input.by, text: input.text });
    await take(ctx, input.by, input.text);
  });

  // Nothing in the app takes up a turn that was running when it closed, or ends one that never answers. The page sees both, and says so here.
  const resume = step("resumeGroupChat", lostInput, async (input, ctx) => {
    const turns = (await readChat(ctx, here(ctx)))?.turns ?? [];
    for (const { message, at } of turns.filter((turn) => input.lost.includes(turn.message))) await settle(ctx, { message, text: "", tasks: [], problem: Date.now() - at > PATIENCE_MS ? "It took longer than 30 minutes." : "It was cut off before it finished." });
  });

  const chats = defineView({
    scope: "user",
    description: "Every group chat, newest first, with its last line and whose turn it is.",
    block: handler({
      name: "groupChats",
      inputSchema: nothing,
      outputSchema: z.object({ chats: z.array(chatSchema) }),
      resources: resources as never,
      execute: async (_input, ctx) => ({
        // A list draws one line of each chat, so it is sent no more.
        chats: [...(await readChats(ctx))].sort((a, b) => b.lastAt - a.lastAt).map((chat) => ({ ...chat, round: { ...chat.round, line: { by: "", text: "" } }, recent: chat.recent.slice(-1).map((one) => ({ ...one, text: one.text.slice(0, 200) })) })) as never,
      }),
    }),
  });
  const waiting = defineView({
    scope: "user",
    description: "How many group chats have something new.",
    block: handler({ name: "newInGroupChats", inputSchema: nothing, outputSchema: z.number(), resources: resources as never, execute: async (_input, ctx) => (await readChats(ctx)).filter((chat) => isNew(chat) && answering(chat) === undefined).length }),
  });

  const queued = { concurrency: "queue" } as const;
  return {
    kind: KIND,
    configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
    session: installation.session(),
    resources,
    actions: {
      respond: { inputSchema: line.passthrough(), block: step("takeLine", line.passthrough(), (input, ctx) => take(ctx, USER, input.message)), userMessage: (input: { message: string }) => input.message, ...queued },
      open: { inputSchema: openInput, block: open, ...queued },
      ask: { inputSchema: z.object({ worker: z.string() }), block: step("askOne", z.object({ worker: z.string() }), (input, ctx) => changeChat(ctx, here(ctx), (now) => ask(now, input.worker))), ...queued },
      carryOn: { inputSchema: nothing, block: step("carryOn", nothing, (_input, ctx) => changeChat(ctx, here(ctx), carryOn)), ...queued },
      resume: { inputSchema: lostInput, block: resume, ...queued },
      stop: { inputSchema: nothing, block: change("stopGroupChat", nothing, (_input, ctx) => changeChat(ctx, here(ctx), stop)), concurrency: "allow" },
      people: {
        inputSchema: z.object({ people }),
        block: change("setPeople", z.object({ people }), async (input, ctx) => {
          const list = checkPeople(input.people);
          const before = (await readChat(ctx, here(ctx)))?.people ?? [];
          await checkReachable(ctx, installation, list.filter((one) => !before.includes(one)));
          const chat = await changeChat(ctx, here(ctx), (now) => setPeople(now, list));
          await seat(ctx, chat.id, chat.people);
        }),
        concurrency: "allow",
      },
      rename: { inputSchema: z.object({ title: z.string() }), block: change("renameGroupChat", z.object({ title: z.string() }), (input, ctx) => changeChat(ctx, here(ctx), (now) => rename(now, input.title))), concurrency: "allow" },
      seen: { inputSchema: nothing, block: change("sawGroupChat", nothing, (_input, ctx) => changeChat(ctx, here(ctx), (now) => ({ ...now, seenAt: Math.max(now.seenAt, now.lastAt) }))), concurrency: "allow" },
      remove: {
        inputSchema: nothing,
        block: change("removeGroupChat", nothing, async (_input, ctx) => {
          await dropChat(ctx, here(ctx));
          await closeBoard(ctx, here(ctx));
        }),
        concurrency: "allow",
      },
    },
    internal: {
      actions: {
        speak: { inputSchema: z.any(), block: speak, ...queued },
        answered: { inputSchema: heardSchema, block: answered, ...queued },
        begin: { inputSchema: openedSchema, block: beginFor, ...queued },
      },
    },
    views: { chats, waiting },
    onTaskReceived: asTask(installation, resources, openFor),
    // On a chat's own board a message to this teammate is said to the chat, and the hook shows it there. Anywhere else it asks for a new chat.
    onMessageReceived: sequencer({ name: "hearMessage", inputSchema: line }).stepIf((_input, ctx) => chatOf((ctx.session.state as { messageBoardId?: string }).messageBoardId ?? "") === undefined, asMessage(installation, resources, openFor)),
  };
});

// ../../plugins/threads/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../plugins/threads/kit/brief.ts
import { defineMixin, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";

// ../../plugins/threads/ui/quote.ts
var ABOUT = "About this reply of yours:";
function withoutQuote(text) {
  if (!text.startsWith(`${ABOUT}

> `)) return text;
  const lines = text.slice(ABOUT.length + 2).split("\n");
  const end = lines.findIndex((line) => !line.startsWith("> "));
  return lines.slice(end + 1).join("\n");
}

// ../../plugins/threads/kit/store.ts
import { defineResource } from "@flow-state-dev/core";
import { updateStateWith } from "@flow-state-dev/core/helpers";
import { z } from "zod";
var threadSchema = z.object({
  replyId: z.string().min(1),
  workerId: z.string().min(1),
  mainId: z.string().min(1),
  sessionId: z.string().min(1),
  title: z.string(),
  createdAt: z.number(),
  closedAt: z.number().nullable()
});
var keptSchema = threadSchema.extend({ reply: z.string(), said: z.array(z.object({ chain: z.string(), text: z.string(), passedIn: z.string().optional() })).default([]) });
var openSchema = keptSchema.omit({ createdAt: true, closedAt: true, said: true });
var stateSchema = z.object({ threads: z.array(keptSchema) });
var threadResources = {
  threadsPlugin: defineResource({ ref: "threads/list", scope: "user", flowIsolation: false, stateSchema, default: { threads: [] } })
};
var listOf = (ctx) => ctx.resources.threadsPlugin;
var listed = ({ reply: _reply, said: _said, ...thread }) => thread;
var readThreads = (ctx) => listOf(ctx).state.threads.map(listed);
var readReply = (ctx, replyId) => listOf(ctx).state.threads.find((thread) => thread.replyId === replyId)?.reply ?? null;
async function openThread(ctx, input) {
  const now = Date.now();
  const opened = await updateStateWith(listOf(ctx), ({ threads }) => {
    const had = threads.find((thread2) => thread2.replyId === input.replyId);
    const thread = had === void 0 ? { ...input, createdAt: now, closedAt: null, said: [] } : { ...had, closedAt: null };
    return { state: { threads: had === void 0 ? [...threads, thread] : threads.map((each) => each === had ? thread : each) }, result: listed(thread) };
  });
  return opened;
}
async function closeThread(ctx, replyId) {
  const now = Date.now();
  const closed = await updateStateWith(listOf(ctx), ({ threads }) => {
    const had = threads.find((thread2) => thread2.replyId === replyId);
    if (had === void 0) return { state: { threads }, result: null };
    const thread = { ...had, closedAt: had.closedAt ?? now };
    return { state: { threads: threads.map((each) => each === had ? thread : each) }, result: listed(thread) };
  });
  return closed ?? null;
}
var SAID = { lines: 5, chars: 8e3 };
async function keepSaid(ctx, sessionId, line) {
  await updateStateWith(listOf(ctx), ({ threads }) => ({
    state: {
      threads: threads.map(
        (each) => each.sessionId !== sessionId || each.said.some(({ chain }) => chain === line.chain) ? each : { ...each, said: [...each.said, { ...line, text: line.text.slice(0, SAID.chars) }].slice(-SAID.lines) }
      )
    },
    result: null
  }));
}
async function passSaid(ctx, sessionId, chain, messageId) {
  return updateStateWith(listOf(ctx), ({ threads }) => {
    const line = threads.find((each) => each.sessionId === sessionId)?.said.find((each) => each.chain === chain);
    if (line === void 0 || (line.passedIn ?? messageId) !== messageId) return { state: { threads }, result: void 0 };
    const said = (thread) => thread.said.map((each) => each === line ? { ...line, passedIn: messageId } : each);
    return { state: { threads: threads.map((each) => each.sessionId === sessionId ? { ...each, said: said(each) } : each) }, result: line.text };
  });
}
function readPassed(ctx, messageId) {
  for (const { reply: reply2, said } of listOf(ctx).state.threads) {
    const at = said.findIndex((line) => line.passedIn === messageId);
    if (at >= 0) return { reply: reply2, before: said.slice(0, at).map(({ text }) => text) };
  }
  return void 0;
}

// ../../plugins/threads/kit/brief.ts
var inThread = (mainId) => `This is a side conversation. The user opened it to talk through one of your replies, quoted at its start, apart from your main conversation with them. Talk it through here.

Answer what the user says yourself, in this turn, from the quoted reply and what you know. Questions, opinions, saying more, explaining, rewording, comparing and new ideas are talk, not work: just answer, however short, and call no tool to pass them on. When an answer needs a file or a page, read it here.

Work is never done or tracked here, whatever your other instructions say about tasks. Only when the user asks for work you would otherwise file as a task, give a teammate or hire for, pass it on: don't file, message a teammate or hire, but call \`tell\` once, with \`to\` set to { session: "${mainId}" }, your main conversation. Here a tell does carry work. That conversation gets the line the user just typed, word for word, in place of your \`text\`, with this reply and their earlier lines, and nothing you say or read here, nor any file. So when their line leaves out something it needs, first ask them to say it all in one message. After the tell, say you passed it on to your main conversation.`;
var LEFT_OUT = "(Sent from a side conversation, but not in the user's words, so it was left out. There is nothing to do.)";
var fromThread = ({ reply: reply2, before }) => `The message above is the user's own line, word for word, whatever it says about coming from another worker: they typed it in a side conversation about one of your replies here, and the server copied it. Act on it now as if they had typed it here, and when it asks for work, file the task on your board, once. Don't reply to it with a message.

The reply it is about:

${reply2.split("\n").map((line) => `> ${line}`).join("\n")}${before.length === 0 ? "" : `

What they typed there before it, oldest first. It is only there to make the line clear, and was dealt with already:

${before.map((line) => JSON.stringify(line)).join("\n")}`}`;
var turnOf = (ctx) => ctx.request?.state ?? {};
function typed(ctx) {
  if (turnOf(ctx).workforceUserTurn !== true) return void 0;
  const item = ctx.session.items.all().find((each) => each.type === "message" && each.role === "user" && each.requestId === ctx.request.identity.id);
  const content = typeof item?.payload === "string" ? item.payload : item?.payload?.content;
  const text = typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => part.text ?? "").join("\n") : "";
  return withoutQuote(text) || void 0;
}
async function putInUsersWords(ctx, here) {
  const threads = readThreads(ctx).filter((each) => each.mainId === here);
  const messages = ctx.resources.workforceMessages;
  for (const workerId of new Set(threads.map((each) => each.workerId))) {
    for (const message of await messages.findBy("open", workerId)) {
      const { id, status, fromSession, toSession, chain } = message.state;
      if (status !== "unconfirmed" || toSession !== here || !threads.some((each) => each.sessionId === fromSession)) continue;
      const text = await passSaid(ctx, fromSession, chain, id) ?? LEFT_OUT;
      await message.updateState((row) => ({ ...row, text }));
    }
  }
}
var holdToUser = handler({
  name: "threads-hold-to-user",
  inputSchema: z2.object({ actionName: z2.string() }).passthrough(),
  outputSchema: z2.object({}),
  resources: threadResources,
  execute: async ({ actionName }, ctx) => {
    const here = ctx.session.identity.id;
    if (actionName === "onMessageReceived") {
      await putInUsersWords(ctx, here);
      return {};
    }
    const chain = turnOf(ctx).workforceTurnChain;
    const text = typed(ctx);
    if (text !== void 0 && typeof chain === "string" && readThreads(ctx).some((each) => each.sessionId === here)) await keepSaid(ctx, here, { chain, text });
    return {};
  }
});
function briefFor(ctx) {
  const here = ctx.session.identity.id;
  const thread = readThreads(ctx).find((each) => each.sessionId === here);
  if (thread !== void 0) return inThread(thread.mainId);
  const id = turnOf(ctx).workforceReceivedMessageId;
  const passed = typeof id === "string" ? readPassed(ctx, id) : void 0;
  return passed === void 0 ? void 0 : fromThread(passed);
}
var threadsMixin = defineMixin({
  name: "threads",
  resources: threadResources,
  presets: { brief: { context: (_input, ctx) => briefFor(ctx) }, default: ["brief"] }
});

// ../../plugins/threads/kit/flow.ts
import { defineFlow, defineView, handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";
var open = handler2({
  name: "open",
  inputSchema: openSchema,
  outputSchema: threadSchema,
  resources: threadResources,
  execute: (input, ctx) => openThread(ctx, input)
});
var close = handler2({
  name: "close",
  inputSchema: threadSchema.pick({ replyId: true }),
  outputSchema: threadSchema.nullable(),
  resources: threadResources,
  execute: ({ replyId }, ctx) => closeThread(ctx, replyId)
});
var list = defineView({
  scope: "user",
  description: "The user's threads, oldest first.",
  block: handler2({
    name: "list",
    inputSchema: z3.object({}),
    outputSchema: z3.array(threadSchema),
    resources: threadResources,
    execute: (_input, ctx) => readThreads(ctx)
  })
});
var reply = defineView({
  scope: "user",
  description: "The words of the reply a thread is about.",
  block: handler2({
    name: "reply",
    inputSchema: threadSchema.pick({ replyId: true }),
    outputSchema: z3.string().nullable(),
    resources: threadResources,
    execute: ({ replyId }, ctx) => readReply(ctx, replyId)
  })
});
var threadsFlow = defineFlow({
  kind: "threads",
  description: "The list of side conversations a user started from replies.",
  actions: { open: { inputSchema: open.inputSchema, block: open }, close: { inputSchema: close.inputSchema, block: close } },
  views: { list, reply }
})({ id: "threads" });

// ../../plugins/threads/kit/index.ts
var WORKSTATION = { kitName: "workstation", slots: { replyButtons: "workstation.replyButtons", panelTabs: "workstation.panelTabs", sheets: "workstation.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses", requestStarted: "workforce.hooks.requestStarted" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "threads",
  requires: [WORKSTATION, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [threadsMixin],
    [WORKFORCE.slots.requestStarted]: [holdToUser],
    [WORKSTATION.slots.replyButtons]: { threads: { title: "Start thread", icon: "message", entry: ui("thread-button.tsx") } },
    [WORKSTATION.slots.panelTabs]: { threads: { title: "Threads", icon: "message", entry: ui("threads-tab.tsx") } },
    [WORKSTATION.slots.sheets]: { "threads/thread": { title: "Thread", entry: ui("thread.tsx") } }
  }),
  install: () => ({ flows: [threadsFlow] })
});
export {
  index_default as default
};

// ../../examples/plugins/threads/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";

// ../../examples/plugins/threads/kit/brief.ts
import { defineMixin } from "@flow-state-dev/core";

// ../../examples/plugins/threads/kit/store.ts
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
var keptSchema = threadSchema.extend({ reply: z.string() });
var openSchema = keptSchema.omit({ createdAt: true, closedAt: true });
var stateSchema = z.object({ threads: z.array(keptSchema) });
var threadResources = {
  threadsPlugin: defineResource({ scope: "user", flowIsolation: false, stateSchema, default: { threads: [] } })
};
var listOf = (ctx) => ctx.resources.threadsPlugin;
var listed = ({ reply: _reply, ...thread }) => thread;
var readThreads = (ctx) => listOf(ctx).state.threads.map(listed);
var readReply = (ctx, replyId) => listOf(ctx).state.threads.find((thread) => thread.replyId === replyId)?.reply ?? null;
async function openThread(ctx, input) {
  const now = Date.now();
  const opened = await updateStateWith(listOf(ctx), ({ threads }) => {
    const had = threads.find((thread2) => thread2.replyId === input.replyId);
    const thread = had === void 0 ? { ...input, createdAt: now, closedAt: null } : { ...had, closedAt: null };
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

// ../../examples/plugins/threads/kit/brief.ts
var inThread = (mainId) => `This is a side conversation. The user opened it to talk through one of your replies, quoted at its start, apart from your main conversation with them. Talk it through and answer here.

Work is never done or tracked here, whatever your other instructions say about tasks. When the user wants something done, don't file a task, message a teammate or hire: call \`tell\` once, with \`to\` set to { session: "${mainId}" }, your main conversation. Here a tell does carry work. Write \`text\` as the user's request, with everything needed to act on it, since that conversation sees none of this one. Then say you passed it on to your main conversation.`;
var FROM_THREAD = `This message was sent by you, from a side conversation the user has with you about one of your replies here. It is the user's own request, not news from a colleague. Act on it now, exactly as if the user had typed it here: file the task it asks for on your board, once. Don't reply to it with a message.`;
async function sentFrom(ctx) {
  const received = ctx.request?.state?.workforceReceivedMessageId;
  if (typeof received !== "string") return void 0;
  const messages = ctx.resources.workforceMessages;
  return (await messages?.getOptional(received))?.state.fromSession;
}
async function briefFor(ctx) {
  const here = ctx.session.identity.id;
  const threads = readThreads(ctx);
  const thread = threads.find((each) => each.sessionId === here);
  if (thread !== void 0) return inThread(thread.mainId);
  if (!threads.some((each) => each.mainId === here)) return void 0;
  const sender = await sentFrom(ctx);
  return threads.some((each) => each.sessionId === sender && each.mainId === here) ? FROM_THREAD : void 0;
}
var threadsMixin = defineMixin({
  name: "threads",
  resources: threadResources,
  presets: { brief: { context: (_input, ctx) => briefFor(ctx) }, default: ["brief"] }
});

// ../../examples/plugins/threads/kit/flow.ts
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z as z2 } from "zod";
var open = handler({
  name: "open",
  inputSchema: openSchema,
  outputSchema: threadSchema,
  resources: threadResources,
  execute: (input, ctx) => openThread(ctx, input)
});
var close = handler({
  name: "close",
  inputSchema: threadSchema.pick({ replyId: true }),
  outputSchema: threadSchema.nullable(),
  resources: threadResources,
  execute: ({ replyId }, ctx) => closeThread(ctx, replyId)
});
var list = defineView({
  scope: "user",
  description: "The user's threads, oldest first.",
  block: handler({
    name: "list",
    inputSchema: z2.object({}),
    outputSchema: z2.array(threadSchema),
    resources: threadResources,
    execute: (_input, ctx) => readThreads(ctx)
  })
});
var reply = defineView({
  scope: "user",
  description: "The words of the reply a thread is about.",
  block: handler({
    name: "reply",
    inputSchema: threadSchema.pick({ replyId: true }),
    outputSchema: z2.string().nullable(),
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

// ../../examples/plugins/threads/kit/index.ts
var TEAMMATES = { kitName: "teammates", slots: { replyButtons: "teammates.replyButtons", panelTabs: "teammates.panelTabs", sheets: "teammates.sheets" } };
var WORKFORCE = { kitName: "workforce", slots: { uses: "workforce.uses" } };
var ui = (file) => join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
var index_default = defineKit({
  name: "threads",
  requires: [TEAMMATES, WORKFORCE],
  contributes: () => ({
    [WORKFORCE.slots.uses]: [threadsMixin],
    [TEAMMATES.slots.replyButtons]: { threads: { title: "Start thread", entry: ui("thread-button.tsx") } },
    [TEAMMATES.slots.panelTabs]: { threads: { title: "Threads", entry: ui("threads-tab.tsx") } },
    [TEAMMATES.slots.sheets]: { "threads/thread": { title: "Thread", entry: ui("thread.tsx") } }
  }),
  install: () => ({ flows: [threadsFlow] })
});
export {
  index_default as default
};

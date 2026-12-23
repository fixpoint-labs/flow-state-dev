/** The `threads` flow: the list as a live view, and the two actions that change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { closeThread, openSchema, openThread, readReply, readThreads, threadResources, threadSchema } from "./store";

const open = handler({
  name: "open",
  inputSchema: openSchema,
  outputSchema: threadSchema,
  resources: threadResources,
  execute: (input, ctx) => openThread(ctx, input),
});

const close = handler({
  name: "close",
  inputSchema: threadSchema.pick({ replyId: true }),
  outputSchema: threadSchema.nullable(),
  resources: threadResources,
  execute: ({ replyId }, ctx) => closeThread(ctx, replyId),
});

const list = defineView({
  scope: "user",
  description: "The user's threads, oldest first.",
  block: handler({
    name: "list",
    inputSchema: z.object({}),
    outputSchema: z.array(threadSchema),
    resources: threadResources,
    execute: (_input, ctx) => readThreads(ctx),
  }),
});

const reply = defineView({
  scope: "user",
  description: "The words of the reply a thread is about.",
  block: handler({
    name: "reply",
    inputSchema: threadSchema.pick({ replyId: true }),
    outputSchema: z.string().nullable(),
    resources: threadResources,
    execute: ({ replyId }, ctx) => readReply(ctx, replyId),
  }),
});

/** The flow the plugin's screens read (`list`, `reply`) and send to (`open`, `close`). */
export const threadsFlow = defineFlow({
  kind: "threads",
  description: "The list of side conversations a user started from replies.",
  actions: { open: { inputSchema: open.inputSchema, block: open }, close: { inputSchema: close.inputSchema, block: close } },
  views: { list, reply },
})({ id: "threads" });

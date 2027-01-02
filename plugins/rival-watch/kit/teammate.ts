/**
 * How the rest of the team asks about the competitors: this plugin's own teammate runs on this plugin's own
 * flow. Whatever it is sent, a question, a message or a task, it answers from the log, by code. It has no model
 * and no tool, and nothing here reads a page, changes the log or marks a change as seen.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { readWatch, resources } from "./store";
import { logInWords } from "./told";

function answer(ctx: BlockContext, question: string): string {
  const said = logInWords(readWatch(ctx), question, Date.now());
  ctx.emit.message(said);
  return said;
}

const line = z.object({ message: z.string() });
const respond = handler({ name: "answerAboutRivals", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => answer(ctx, message) });

type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string } } | undefined> };
/** The question is read from the message log, because what a turn is handed has instructions for a model around it. */
const hear = handler({
  name: "hearQuestion",
  inputSchema: line,
  outputSchema: z.string(),
  resources: { ...resources, ...workerMessagesResources },
  execute: async (_input, ctx) => {
    const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
    const row = await (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages.getOptional(id);
    return answer(ctx, row?.state.text ?? "");
  },
});
const takeTask = handler({
  name: "takeQuestion",
  inputSchema: z.object({ title: z.string().optional(), goal: z.string() }),
  outputSchema: z.string(),
  resources,
  execute: ({ title = "", goal }, ctx) => answer(ctx, `${goal}\n${title}`),
});

export const WATCHER = "rival-watch-watcher";

/** The flow this plugin's teammate runs on. */
export const teammate = workerFlow((installation) => ({
  kind: WATCHER,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: WATCHER, block: takeTask, inputSchema: taskInputSchema(z.object({})) }),
  onMessageReceived: hear,
}));

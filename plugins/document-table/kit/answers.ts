/**
 * How the team asks about the documents: this plugin's own teammate runs on this plugin's own flow, and
 * answers from the tables the user has, with no model. It reads no document and changes nothing. No tool
 * is added to anyone.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { allDocuments, allTables, resources } from "./store";
import { told } from "./told";

async function answer(ctx: BlockContext, ask: string): Promise<string> {
  const [tables, documents] = await Promise.all([allTables(ctx), allDocuments(ctx)]);
  const words = told(tables.map((table) => ({ table, documents: documents.filter((one) => one.table === table.id).sort((a, b) => a.addedAt - b.addedAt) })), ask, Date.now());
  ctx.emit.message(words);
  return words;
}

const line = z.object({ message: z.string() });
const respond = handler({ name: "answerUser", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => answer(ctx, message) });
type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string } } | undefined> };
/** Read from the message log, because what a turn is handed has words for a model around it, which could name a document. */
const hear = handler({
  name: "answerTeammate",
  inputSchema: line,
  outputSchema: z.string(),
  resources: { ...resources, ...workerMessagesResources },
  execute: async (_input, ctx) => {
    const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
    const sent = await (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages.getOptional(id);
    return sent === undefined ? "This message is gone." : answer(ctx, sent.state.text);
  },
});
const takeTask = handler({
  name: "answerTask",
  inputSchema: z.object({ title: z.string().optional(), goal: z.string() }),
  outputSchema: z.string(),
  resources,
  execute: ({ title = "", goal }, ctx) => answer(ctx, `${goal}\n${title}`),
});

export const ANSWERS = "document-table-answers";

/** The flow this plugin's teammate runs on. */
export const answers = workerFlow((installation) => ({
  kind: ANSWERS,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: ANSWERS, block: takeTask, inputSchema: taskInputSchema(z.object({})) }),
  onMessageReceived: hear,
}));

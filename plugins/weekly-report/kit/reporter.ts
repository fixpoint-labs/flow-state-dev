/**
 * How the team asks about a week: this plugin's own teammate runs on this plugin's own flow, and answers from
 * the reports the user has, with no model. It starts no report, since that reads GitHub and calls a model. No
 * tool is added to anyone.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { inAnswer, missing, weekMeant } from "./answer";
import { readReport, readShelf, resources } from "./store";

async function answer(ctx: BlockContext, question: string): Promise<string> {
  const now = Date.now();
  const shelf = readShelf(ctx);
  const week = weekMeant(question, now);
  const report = shelf.repository === null ? null : await readReport(ctx, shelf.repository, week);
  const words = report === null ? missing(shelf, week, now) : inAnswer(report, shelf, question);
  ctx.emit.message(words);
  return words;
}

const line = z.object({ message: z.string() });
const respond = handler({ name: "answerUser", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => answer(ctx, message) });
type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string } } | undefined> };
/** Read from the message log, because what a turn is handed has words for a model around it, which could name a day. */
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
const input = z.object({});
const takeTask = handler({
  name: "answerTask",
  inputSchema: z.object({ title: z.string().optional(), goal: z.string() }),
  outputSchema: z.string(),
  resources,
  execute: ({ title = "", goal }, ctx) => answer(ctx, `${goal}\n${title}`),
});

export const REPORTER = "weekly-report-reporter";

/** The flow this plugin's teammate runs on. */
export const reporter = workerFlow((installation) => ({
  kind: REPORTER,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: REPORTER, block: takeTask, inputSchema: taskInputSchema(input) }),
  onMessageReceived: hear,
}));

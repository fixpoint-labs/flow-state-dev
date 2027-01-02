/**
 * How the rest of the team asks about the register: this plugin's own teammate runs on this plugin's own
 * flow. Whatever it is sent, a question, a message or a task, it answers with what is open, written by code.
 * It has no model and no tool, and nothing here can start a review or change a finding.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { Refused } from "../ui/rules";
import { projectFolder } from "./files";
import { due, isRunning } from "./flow";
import { look, readRegister, resources } from "./store";
import { type Cover, openInWords } from "./told";

async function answer(ctx: BlockContext, question: string): Promise<string> {
  const register = readRegister(ctx);
  const cover = async (): Promise<Cover> => {
    try {
      const { changed, unread } = await due(ctx, projectFolder(ctx));
      return { changed: changed.length, unread: unread.length };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { problem: error.message };
    }
  };
  const said = openInWords({ register, seen: await look(ctx, register), running: isRunning(register), cover: await cover(), question });
  ctx.emit.message(said);
  return said;
}

const line = z.object({ message: z.string() });
const respond = handler({ name: "answerAboutFindings", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => answer(ctx, message) });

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
const takeTask = handler({ name: "takeQuestion", inputSchema: z.object({ goal: z.string() }), outputSchema: z.string(), resources, execute: ({ goal }, ctx) => answer(ctx, goal) });

export const REGISTER = "security-review-register";

/** The flow this plugin's teammate runs on. */
export const teammate = workerFlow((installation) => ({
  kind: REGISTER,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: REGISTER, block: takeTask, inputSchema: taskInputSchema(z.object({})) }),
  onMessageReceived: hear,
}));

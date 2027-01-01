/**
 * How teammates use the hub: this plugin's own teammate runs on this plugin's own flow. What one tells
 * it, or gives it as a task, is kept in the inbox word for word. A question a teammate waits on is
 * answered with the notes that fit, by code. It has no tool, and gives nobody one.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { LONGEST } from "../ui/rules";
import { keep, type Keeping, keyOf, kindSchema, resources } from "./store";
import { answered } from "./words";

/** Said in this teammate's own conversation too, where the user can see what the team was told. */
const say = (ctx: BlockContext, words: string): string => {
  ctx.emit.message(words);
  return words;
};
async function kept(ctx: BlockContext, one: Keeping): Promise<string> {
  const { again } = await keep(ctx, one);
  return again ? "The Knowledge Hub has this already." : "Kept in the Knowledge Hub’s inbox, word for word. It goes into the notes with the next filing.";
}

const input = z.object({
  do: z.enum(["keep", "find"]).describe('"keep": put the goal in the inbox, word for word. "find": answer with the notes on what the goal asks.'),
  kind: kindSchema.optional().describe("For keep: what it is, as far as you can tell."),
  situation: z.string().max(LONGEST.situation).optional().describe("For keep: what was going on when it came up."),
});
const task = z.object({ taskId: z.string(), goal: z.string(), input, deps: z.record(z.string(), z.unknown()).optional() });
const takeTask = handler({
  name: "takeHubTask",
  inputSchema: task,
  outputSchema: z.string(),
  resources,
  execute: async ({ taskId, goal, input: { do: job, kind, situation }, deps = {} }, ctx) => {
    if (job === "find") return say(ctx, await answered(ctx, goal));
    const results = Object.values(deps);
    const texts = results.filter((one): one is string => typeof one === "string" && one.trim() !== "");
    if (results.length > 0 && texts.length === 0) throw new Error("The task it waited for has no text as its result.");
    return say(ctx, await kept(ctx, { id: keyOf("t", taskId), text: texts.length > 0 ? texts.join("\n\n") : goal, by: "teammate", name: "Your team", kind, situation }));
  },
});

type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string; readonly deadlineAt?: number; readonly hop: number; readonly chain?: string } } | undefined> };
/** Read from the message log, because what a turn is handed has instructions for a model around it. */
const takeMessage = handler({
  name: "takeHubMessage",
  inputSchema: z.object({ message: z.string() }),
  outputSchema: z.string(),
  resources: { ...resources, ...workerMessagesResources },
  execute: async (_input, ctx) => {
    const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
    const row = (await (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages.getOptional(id))?.state;
    if (row === undefined) return say(ctx, "This message is gone.");
    // Told by whoever the user was talking to, in that same turn: the hub may have the user's own words for it too.
    const turn = row.hop === 1 ? row.chain : undefined;
    // Only a question has a time its sender waits until.
    return say(ctx, row.deadlineAt === undefined ? await kept(ctx, { id: keyOf("m", id), text: row.text, by: "teammate", name: "Your team", turn }) : await answered(ctx, row.text));
  },
});
const line = z.object({ message: z.string() });
/** The user, in this teammate's own conversation, looks something up. */
const respond = handler({ name: "askHub", inputSchema: line, outputSchema: z.string(), resources, execute: async ({ message }, ctx) => say(ctx, await answered(ctx, message)) });

export const LIBRARIAN = "knowledge-hub-librarian";

/** The flow this plugin's teammate runs on. */
export const librarian = workerFlow((installation) => ({
  kind: LIBRARIAN,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: "knowledge-hub-task", block: takeTask, inputSchema: taskInputSchema(input) }),
  onMessageReceived: takeMessage,
}));

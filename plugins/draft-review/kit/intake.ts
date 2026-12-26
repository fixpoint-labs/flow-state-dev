/** How a teammate's text reaches Draft Review: this plugin's own teammate runs on this plugin's own flow, which takes a task or a message and starts a review of the text as the server stored it. No model runs and no tool is added. */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { workerConfigSchema, workerFlow, workerMessagesResources } from "@flow-state-dev/workforce";
import { z } from "zod";
import { begin, Refused } from "../ui/rules";
import { addReview, readList, resources } from "./store";

/** What this reads of a stored task. */
interface Task {
  readonly title?: string;
  readonly goal: string;
  readonly deps?: readonly string[];
  readonly output?: unknown;
  readonly assignee?: string;
}
type Stored<T> = { getOptional(id: string): Promise<{ readonly state: T } | undefined> };

/** The tasks of the conversation that filed the running one. Every value read here was written by the server. */
function filed(ctx: BlockContext): { id: string; tasks: Stored<Task> } {
  const { taskId, filingSessionId } = ctx.session.state as { taskId?: unknown; filingSessionId?: unknown };
  if (typeof taskId !== "string" || typeof filingSessionId !== "string") throw new Refused("This task doesn't say which conversation it came from.");
  // `<conversation>~<digest>`
  const session = filingSessionId.slice(0, filingSessionId.lastIndexOf("~"));
  return { id: taskId, tasks: (ctx.resources.at({ session }) as unknown as { tasks: Stored<Task> }).tasks };
}

/** A teammate as people read it: `teammates.chief-of-staff` is Chief of Staff. */
const named = (id = "") => id.slice(id.lastIndexOf(".") + 1).split("-").map((word) => (word === "of" ? word : word.charAt(0).toUpperCase() + word.slice(1))).join(" ");

/** Start the review, once for each task or message, and say so in this teammate's own conversation. */
async function start(ctx: BlockContext, id: string, kind: string, text: string, by: string, title?: string): Promise<string> {
  const review = begin({ id: `${kind[0]}-${id}`.slice(0, 80), text, title, by, source: { kind, id } }, Date.now());
  if (!readList(ctx).some((one) => one.id === review.id)) await addReview(ctx, review);
  const said = `"${review.title}" is waiting in Draft Review.`;
  ctx.emit.message(said);
  return said;
}

const line = z.object({ message: z.string() });

/** A task: its goal is the text, or the results of the tasks it waited for are. */
const takeTask = handler({
  name: "takeDraftTask",
  inputSchema: line,
  outputSchema: z.string(),
  resources,
  execute: async (_input, ctx) => {
    const { id, tasks } = filed(ctx);
    const task = (await tasks.getOptional(id))?.state;
    if (task === undefined) throw new Refused("This task is gone.");
    const before = (await Promise.all((task.deps ?? []).map((dep) => tasks.getOptional(dep)))).flatMap((one) => (one === undefined ? [] : [one.state]));
    const results = before.filter((one) => typeof one.output === "string" && one.output.trim() !== "");
    if (before.length > 0 && results.length === 0) throw new Refused("The task it waited for has no text as its result.");
    const text = results.length > 0 ? results.map((one) => one.output as string).join("\n\n") : task.goal;
    return start(ctx, id, "task", text, named(results.at(-1)?.assignee), task.title);
  },
});

/** A message: its words are the text. Read from the log, because what a turn is handed has instructions for a model around it. */
const takeMessage = handler({
  name: "takeDraftMessage",
  inputSchema: line,
  outputSchema: z.string(),
  resources: { ...resources, ...workerMessagesResources },
  execute: async (_input, ctx) => {
    const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
    const row = (await (ctx.resources as unknown as { workforceMessages: Stored<{ text: string; from: string }> }).workforceMessages.getOptional(id))?.state;
    if (row === undefined) throw new Refused("This message is gone.");
    return start(ctx, id, "message", row.text, named(row.from));
  },
});

const respond = handler({
  name: "draftReviewDoor",
  inputSchema: line,
  outputSchema: z.string(),
  execute: (_input, ctx) => {
    const said = "Open Draft Review and paste the text there.";
    ctx.emit.message(said);
    return said;
  },
});

export const INBOX = "draft-review-inbox";

/** The flow this plugin's teammate runs on. */
export const inbox = workerFlow((installation) => ({
  kind: INBOX,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (input: { message: string }) => input.message } },
  onTaskReceived: takeTask,
  onMessageReceived: takeMessage,
}));

/**
 * How teammates use the log: this plugin's own teammate runs on this plugin's own flow. A task adds
 * feedback or asks for a report, a question a teammate waits on is answered with a report, and other
 * messages are feedback. What it adds waits for the user like any other. It has no tool, and gives
 * nobody one.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { canContinue, shown } from "../ui/rules";
import { readSource } from "./reader";
import { report } from "./report";
import { keep, readLog, resources } from "./store";

const name = z.string().max(120).optional();
const jobSchema = z.object({
  do: z.enum(["add", "report"]).describe('"add": keep the feedback in the goal. "report": say what customers ask for, the goal being the question.'),
  customer: name.describe("For add: the company or customer all of it is from, only when you were told. Leave it out when the text says, or nobody did."),
  person: name.describe("For add: who said it, only when you were told."),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("For add: the day it was said, YYYY-MM-DD, only when you were told."),
});
const taskSchema = z.object({ taskId: z.string(), title: z.string().optional(), goal: z.string(), input: jobSchema, deps: z.record(z.string(), z.unknown()).optional() });

/** What a taken job came to: words to answer with, or a source to read first. */
const taken = z.object({ said: z.string().optional(), source: z.string().optional() });
type Taken = z.infer<typeof taken>;

async function add(ctx: BlockContext, id: string, title: string, text: string, from: Pick<z.infer<typeof jobSchema>, "customer" | "person" | "date"> = {}): Promise<Taken> {
  const source = id.slice(0, 80);
  // A task that runs again goes on with what it kept.
  if (readLog(ctx).sources.some((one) => one.id === source)) return { source };
  const { refused } = await keep(ctx, { id: source, title, kind: "team" }, [{ text, customer: from.customer ?? "", person: from.person ?? "", email: "", date: from.date ?? null }]);
  return refused === undefined ? { source } : { said: `Nothing was added to Feedback Log. ${refused}` };
}

const takeTask = handler({
  name: "takeFeedbackTask",
  inputSchema: taskSchema,
  outputSchema: taken,
  resources,
  execute: async ({ taskId, title, goal, input, deps = {} }, ctx) => {
    if (input.do === "report") return { said: report(readLog(ctx), goal, Date.now()) };
    const results = Object.values(deps);
    const texts = results.filter((one): one is string => typeof one === "string" && one.trim() !== "");
    if (results.length > 0 && texts.length === 0) return { said: "Nothing was added to Feedback Log. The task it waited for has no text as its result." };
    return add(ctx, `task-${taskId}`, title ?? "Feedback", texts.length > 0 ? texts.join("\n\n") : goal, input);
  },
});

type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string; readonly deadlineAt?: number } } | undefined> };
/** Read from the message log, because what a turn is handed has instructions for a model around it. */
const takeMessage = handler({
  name: "takeFeedbackMessage",
  inputSchema: z.object({ message: z.string() }),
  outputSchema: taken,
  resources: { ...resources, ...workerMessagesResources },
  execute: async (_input, ctx) => {
    const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
    const row = (await (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages.getOptional(id))?.state;
    if (row === undefined) return { said: "This message is gone." };
    // Only a question has a time its sender waits until.
    return row.deadlineAt === undefined ? add(ctx, `message-${id}`, "Feedback from a message", row.text) : { said: report(readLog(ctx), row.text, Date.now()) };
  },
});

/** How the reading went, without a word of the feedback. */
function outcome(ctx: BlockContext, id: string): string {
  const its = shown(readLog(ctx), Date.now()).sources.find((one) => one.id === id);
  if (its === undefined) return "The user removed it from Feedback Log.";
  if (its.trouble !== null || its.state !== "done") return `Feedback Log kept the text, but reading it didn't finish. ${its.trouble ?? ""} The user can try again there, under Sources.`.replace("  ", " ");
  if (its.waiting > 0) return `${its.waiting} ${its.waiting === 1 ? "request waits" : "requests wait"} for the user in Feedback Log, under Review. Nothing counts until they accept it.`;
  return its.found > 0 ? "The user has decided on all of it in Feedback Log." : "Feedback Log kept the text and found no new requests in it.";
}
const answer = handler({
  name: "answerFeedbackJob",
  inputSchema: taken,
  outputSchema: z.string(),
  resources,
  execute: ({ said, source }, ctx) => {
    const words = said ?? outcome(ctx, source!);
    ctx.emit.message(words);
    return words;
  },
});
const unread = ({ source }: Taken, ctx: BlockContext): boolean => {
  const its = readLog(ctx).sources.find((one) => one.id === source);
  return its !== undefined && canContinue(its, Date.now());
};
const readFirst = sequencer({ name: "feedback-log-read-job", inputSchema: taken })
  .tapIf(unread as never, ({ source }: Taken) => ({ source: source! }), readSource)
  .step(answer);

const line = z.object({ message: z.string() });
const respond = handler({
  name: "feedbackLogDoor",
  inputSchema: line,
  outputSchema: z.string(),
  execute: (_input, ctx) => {
    const said = "Open Feedback Log and add the feedback there.";
    ctx.emit.message(said);
    return said;
  },
});

export const INBOX = "feedback-log-inbox";

/** The flow this plugin's teammate runs on. */
export const inbox = workerFlow((installation) => ({
  kind: INBOX,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: respond, userMessage: (input: { message: string }) => input.message } },
  onTaskReceived: workerTaskEntry({ name: "feedback-log-task", block: sequencer({ name: "feedback-log-work-task", inputSchema: taskSchema }).step(takeTask).step(readFirst), inputSchema: taskInputSchema(jobSchema) }),
  onMessageReceived: sequencer({ name: "feedback-log-hear", inputSchema: line }).step(takeMessage).step(readFirst),
}));

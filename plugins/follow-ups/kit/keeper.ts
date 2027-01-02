/**
 * How the team uses Follow-ups: this plugin's own teammate runs on this plugin's own flow. A task brings
 * meeting notes, which are read as pasted ones are and only propose. A question gets the open list, written
 * by code. No tool is added to anyone, and nothing here can add, move or close a promise.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { type Book, BUSY, dayOf, isDay, isReading, LONGEST } from "../ui/rules";
import { ADDED_BEFORE, begun, open, readOne } from "./flow";
import { bookNow, change, dropTexts, readBook, resources } from "./store";
import { foundInWords, openInWords } from "./words";

const today = () => dayOf(new Date());
/** Said in this teammate's own conversation too, where the user can see what the team was told. */
const say = (ctx: BlockContext, words: string): string => {
  ctx.emit.message(words);
  return words;
};

// --- A task: some notes to read ------------------------------------------------------------------

const input = z.object({
  day: z.string().refine(isDay, "Not a date.").describe("The day the meeting was held, as YYYY-MM-DD. \"By Friday\" in the notes is counted from it."),
  name: z.string().max(LONGEST.who).optional().describe("The user's own name as the notes write it, when you know it."),
});
/** What this reads of a task. `deps`: the results of the tasks it waited for. */
const task = z.object({ taskId: z.string(), title: z.string().optional(), goal: z.string(), input, deps: z.record(z.unknown()).optional() });

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const beginTask = handler({
  name: "beginTask",
  inputSchema: task,
  outputSchema: begun,
  resources,
  execute: async ({ taskId, title, goal, deps, input: { day, name } }, ctx) => {
    const id = `t-${taskId}`.replace(/[^\w-]/g, "-").slice(0, 60);
    const results = Object.values(deps ?? {}).filter((one): one is string => typeof one === "string" && one.trim() !== "");
    if (deps !== undefined && Object.keys(deps).length > 0 && results.length === 0) throw new Error("The task it waited for has no text as its result.");
    const text = results.length > 0 ? results.join("\n\n") : goal;
    if (text.length > LONGEST.text) throw new Error(`Follow-ups reads up to ${LONGEST.text} characters at a time. Send the notes in parts.`);
    // An earlier try at this task that was cut off.
    if (readBook(ctx).notes.some((one) => one.id === id && one.state !== "read")) await forget(ctx, id);
    // One at a time, as each reading is told what is open. Several notes sent at once wait for each other.
    for (;;) {
      const book = await bookNow(ctx);
      if (book.notes.some((one) => isReading(one, Date.now()))) await pause(500);
      else {
        const known = !book.sample && book.me.length > 0;
        const done = await open(ctx, { id, title: title ?? "", day, me: known ? "" : (name ?? ""), text });
        if (done.refused !== BUSY) return done;
      }
    }
  },
});
async function forget(ctx: BlockContext, id: string): Promise<void> {
  await change(ctx, { do: "forget", id });
  await dropTexts(ctx, [id]);
}
const reportTask = handler({
  name: "reportTask",
  inputSchema: begun,
  outputSchema: z.string(),
  resources,
  execute: async ({ id, refused }, ctx) => {
    if (refused === ADDED_BEFORE) return say(ctx, "These notes were in Follow-ups already, and nothing in them is new.");
    if (refused !== undefined) throw new Error(refused);
    const book = readBook(ctx);
    const note = book.notes.find((one) => one.id === id);
    if (note?.state !== "read") {
      // Nothing half done stays behind, so the same notes can be sent again.
      if (note !== undefined) await forget(ctx, id);
      throw new Error("The team's model didn't finish reading these notes, and nothing was kept. Send them again.");
    }
    return say(ctx, foundInWords(book, note, today()));
  },
});
const takeTask = sequencer({ name: "takeNotes", inputSchema: task })
  .step(beginTask)
  .tapIf((one) => one.refused === undefined, readOne)
  .step(reportTask);

// --- A question: what is open --------------------------------------------------------------------

const line = z.object({ message: z.string() });
const answer = handler({
  name: "answerFromList",
  inputSchema: line,
  outputSchema: z.string(),
  resources,
  execute: ({ message }, ctx) => say(ctx, openInWords(readBook(ctx) as Book, message, today())),
});

export const KEEPER = "follow-ups-keeper";

/** The flow this plugin's teammate runs on. */
export const keeper = workerFlow((installation) => ({
  kind: KEEPER,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: answer, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: KEEPER, block: takeTask, inputSchema: taskInputSchema(input) }),
  onMessageReceived: answer,
}));

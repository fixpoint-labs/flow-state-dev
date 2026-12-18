/**
 * The worker flows under test, written as an app author writes them: against
 * the packages' public exports only, each declaring what it does on a
 * message, on a task, and when a task it filed ends. No board is built,
 * resolved or spread here: `workerFlow` installs it.
 *
 * Each turn is a handler that leaves what it did in `heard`, so the check
 * grades what ran rather than what the board reports.
 *
 * - `crew`: all three entry points. A message `[file:<worker>] <goal>` files
 *   a task for that worker on the session's task board; a task's turn answers
 *   it, or, when its goal says `[split:<a>,<b>]`, splits it into one piece for
 *   each on its own task board; an ending is heard by its own turn.
 * - `hand`: takes tasks only (`onTaskReceived`), and hears a message.
 * - `quiet`: hears a message and takes no task, so no worker on it is a
 *   delegate that takes one.
 * - `asker`: every turn a model's, with the board's tools: on a message or a
 *   task that says `ASK-USER: <question>` it asks the person with `askUser`,
 *   and on one that says `ASK-SESSION <worker>: <question>` it asks that
 *   worker with `askSession`. Its model is the host's to resolve
 *   ({@link ASKER_MODEL}).
 */
import { generator, handler } from "@flow-state-dev/core";
import { workerConfigSchema, workerFlow, type WorkerInstallation, type WorkerTaskBoard } from "@flow-state-dev/workforce";
import { z } from "zod";
import { goalModel } from "../../lib/model.mts";

/** The model `asker`'s turns run on: `GOAL_MODEL`, else a small one the host resolves. */
export const ASKER_MODEL = goalModel();

/** One thing a turn did: the entry it ran on, the worker it ran as, and the message it was handed. */
export type Heard = { entry: "onMessageReceived" | "onTaskReceived" | "onTaskSettled"; worker: string; message: string; filed?: string };

/** Every turn's record, in the order the turns ran. */
export const heard: Heard[] = [];

const doorInput = z.object({ message: z.string() });

/** A turn on `kind` that records itself under `entry` and answers what `answer` returns. */
function turnOn(
  installation: WorkerInstallation,
  kind: string,
  entry: Heard["entry"],
  answer: (message: string, ctx: never) => Promise<{ text: string; filed?: string }>
) {
  return handler({
    name: `entry-points-${kind}-${entry}`,
    inputSchema: doorInput,
    outputSchema: z.string(),
    resources: { ...installation.resources },
    execute: async (input, ctx) => {
      const worker = (await installation.resolveWorker(ctx, kind)).id;
      const { text, filed } = await answer(input.message, ctx as never);
      heard.push({ entry, worker, message: input.message, ...(filed === undefined ? {} : { filed }) });
      return text;
    }
  });
}

/** The door every worker takes a person's message on. */
const respondWith = (block: ReturnType<typeof turnOn>) => ({
  respond: { inputSchema: doorInput.strict(), block, userMessage: (input: { message: string }) => input.message }
});

/** `crew`: files on a message, answers a task, hears an ending. */
export const crewFlow = workerFlow((installation: WorkerInstallation, taskBoard: WorkerTaskBoard) => {
  const onMessage = turnOn(installation, "crew", "onMessageReceived", async (message, ctx) => {
    const ask = /^\[file:([^\]]+)\] (.+)$/.exec(message);
    if (ask === null) return { text: "Noted." };
    const tasks = await taskBoard.tasks(ctx);
    const task = await tasks.createTask({ goal: ask[2]!, assignee: ask[1]! });
    return { text: `Filed ${task.id}.`, filed: task.id };
  });
  const onTask = turnOn(installation, "crew", "onTaskReceived", async (message, ctx) => {
    const split = /\[split:([^\]]+)\]/.exec(message);
    if (split === null) return { text: `done: ${message.slice(0, 80)}` };
    // A task's turn splits it: each piece on its own task board, under the task it works.
    const tasks = await taskBoard.tasks(ctx);
    const pieces = await tasks.createTasks(split[1]!.split(",").map((assignee) => ({ goal: `a piece for ${assignee.trim()} of: ${message.slice(0, 120)}`, assignee: assignee.trim() })));
    return { text: `Split into ${pieces.length}.`, filed: pieces.map((piece) => piece.id).join(",") };
  });
  const onSettled = turnOn(installation, "crew", "onTaskSettled", async () => ({ text: "Heard." }));
  return {
    kind: "crew",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: respondWith(onMessage),
    onMessageReceived: onMessage,
    onTaskReceived: onTask,
    onTaskSettled: onSettled
  };
});

/** `hand`: takes a task and answers it. */
export const handFlow = workerFlow((installation: WorkerInstallation) => {
  const onMessage = turnOn(installation, "hand", "onMessageReceived", async () => ({ text: "I take tasks." }));
  const onTask = turnOn(installation, "hand", "onTaskReceived", async (message) => ({ text: `done: ${message.slice(0, 80)}` }));
  return {
    kind: "hand",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: respondWith(onMessage),
    onMessageReceived: onMessage,
    onTaskReceived: onTask
  };
});

/** `quiet`: hears a message, takes no task. */
export const quietFlow = workerFlow((installation: WorkerInstallation) => {
  const onMessage = turnOn(installation, "quiet", "onMessageReceived", async () => ({ text: "Noted." }));
  return {
    kind: "quiet",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: respondWith(onMessage),
    onMessageReceived: onMessage
  };
});

/** `asker`: a model's turn on every entry, asking the person or a teammate as its message says. */
export const askerFlow = workerFlow((installation: WorkerInstallation, taskBoard: WorkerTaskBoard) => {
  const turn = generator({
    name: "entry-points-asker-turn",
    model: ASKER_MODEL,
    inputSchema: doorInput,
    uses: [taskBoard.tools],
    // Its reply is a message in the conversation, as a person reads it there.
    itemVisibility: { client: true, history: true },
    prompt:
      "You are a worker in a test, and you never answer a question yourself: you ask it with a tool. " +
      "If your message says ASK-USER: <question> and you have not been given its answer yet, call the askUser tool once, " +
      "with questions: [{ kind: \"question\", prompt: <question> }]. Never write the question in your reply instead. " +
      "If your message says ASK-SESSION <worker>: <question>, call the askSession tool once, with to: <worker> and prompt: <question>. " +
      "Once you have the answer (the tool's result, or a later message that answers your question), reply with the answer's words and nothing else. " +
      "Reply Done only to a message that neither asks nor answers a question.",
    user: (input: { message: string }) => input.message
  });
  return {
    kind: "asker",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: respondWith(turn as never),
    onMessageReceived: turn,
    onTaskReceived: turn
  };
});

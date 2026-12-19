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
 *   it; an ending is heard by its own turn.
 * - `hand`: takes tasks only (`onTaskReceived`), and hears a message.
 * - `quiet`: hears a message and takes no task, so no worker on it is a
 *   delegate that takes one.
 */
import { handler } from "@flow-state-dev/core";
import { workerConfigSchema, workerFlow, type WorkerInstallation, type WorkerTaskBoard } from "@flow-state-dev/workforce";
import { z } from "zod";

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
  const onTask = turnOn(installation, "crew", "onTaskReceived", async (message) => ({ text: `done: ${message.slice(0, 80)}` }));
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

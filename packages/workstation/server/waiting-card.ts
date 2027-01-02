/**
 * `showWaitingTask`, the tool a worker brings a waiting task's card into its reply with, so the user answers it
 * where they read about it. Without it the card stays where the wait began, which can be a day further up.
 *
 * It shows a card and answers nothing: the answer is the user's press on it. It reads the
 * running conversation's own board, so a task of any other is refused. A worker picks it with
 * `mixins: { waitingCards: [tool] }`; picked by none, it grants nothing.
 */
import { defineMixin, handler } from "@flow-state-dev/core";
import { isExternalHold, openHolds, type Task } from "@flow-state-dev/orchestration/tasks";
import { WORKER_TASK_BOARD_ID } from "@flow-state-dev/workforce";
import { z } from "zod";
import { WAITING_CARD_DATA_TYPE } from "../src/lib/waiting-card.ts";

const showWaitingTask = handler({
  name: "showWaitingTask",
  description:
    "Show the user the card of a task you filed that waits on them (a review to accept, an approval, a yes to start, or a question), " +
    "right here in your reply, with the buttons that answer it. Call it whenever your reply says a task needs something from them, including one " +
    "that holds up other work, and point them to the card. Never send them to their Inbox or the task for it. " +
    "It only shows the card: the answer is the user's own press, never yours.",
  inputSchema: z.object({ id: z.string().min(1).describe("The waiting task's id, as listTasks gives it.") }).strict(),
  outputSchema: z.union([z.object({ ok: z.literal(true), shown: z.string() }), z.object({ ok: z.literal(false), error: z.string() })]),
  execute: async ({ id }, ctx) => {
    const board = ctx.resources.get(WORKER_TASK_BOARD_ID) as unknown as { getOptional(id: string): Promise<{ state: Task } | undefined> } | undefined;
    const task = (await board?.getOptional(id))?.state;
    if (task === undefined) return { ok: false as const, error: `no_such_task: no task "${id}" is on this conversation's board. listTasks says which are.` };
    if (!openHolds(task).some((hold) => hold.actor === "user" && !isExternalHold(hold))) {
      return { ok: false as const, error: `not_waiting: task "${id}" waits on nothing from the user now, so it has no card to show. Read it again with getTask.` };
    }
    ctx.emit?.data(WAITING_CARD_DATA_TYPE, { taskId: id }, { key: `waiting-card:${id}`, itemVisibility: { client: true, history: false } });
    return { ok: true as const, shown: task.title ?? task.goal };
  },
});

/** The tool, for a worker whose file picks it. */
export const waitingCardsMixin = defineMixin({ name: "waitingCards", presets: { tool: { tools: [showWaitingTask] } } });

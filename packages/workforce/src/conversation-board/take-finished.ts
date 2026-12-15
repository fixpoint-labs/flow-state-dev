// FIX-2159; FIX-2123; FIX-2345.
/**
 * What finished while a user's turn ran: the take that hands a
 * running turn the endings of the tasks its conversation filed, so the worker
 * can answer again with them in the same request, rather than hear them after
 * the reply as a turn of their own.
 *
 * - **{@link takeFinishedTasks}** takes each ending through the take record
 *   `onTaskSettled` uses (orchestration's `takeOwedNotice`), in the
 *   running request's name, and handles it with the conversation's own
 *   handling of a notice (`settleTakenNotice`): `orchestration.taskSettled`
 *   raised (a final failure reported, a failed task's subscriptions ended, by
 *   Workforce's fills), its session freed, deduped and acknowledged. It then says the line under
 *   the delegate's name in this request, and hands the line back. The copy
 *   `onTaskSettled` queued for after the turn finds the notice cleared and
 *   does nothing, so each ending is heard once. The answer again reads each
 *   ending as a `getTask` call and its result, the row in full
 *   (`./task-ending-read`), as a turn a notice wakes does.
 * - **{@link finishedTasksAnswerAgain}** is the pre-built source for the
 *   answer-again step (`defineAgentWorkerFlow({ answerAgain: true })`): the
 *   take, then the lines as the message the worker answers again about.
 *
 * Only a turn a user's own message started takes anything (`isUserTurn`):
 * in a task session the queued handling also does the task's own ending work,
 * and a worker talking to a worker keeps its turn order. Everywhere else the
 * take hands over nothing, and endings arrive after the turn, as before.
 *
 * Which endings: the ones the queued handling says as a line or a woken turn,
 * for a task whose result goes to the filer. A completion, a final failure, a
 * cancel someone else made, a park that asks. Never a routed result
 * (`resultTo: "conversation"`), a retry, an ending held for a request that
 * waited, or a waited-on row's ending: those keep their own paths.
 *
 * At most once, as the queued handling is: a stop after the dedupe write
 * drops the line, and a stop before it leaves the notice taken by this
 * request, for the queued copy to take over once it ends. A final failure the
 * Error Reporter didn't take stops the take before the acknowledgement, the
 * same way.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import {
  takeOwedNotice,
  decideNotice,
  owedNotices,
  owesAnyNotice,
  readCommittedTask,
  taskSettledHook,
  taskSettledValue,
} from "@flow-state-dev/orchestration/internal";
import {
  isTerminalStatus,
  noticeMetadata,
  noticeText,
  type TaskNotice
} from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { isUserTurn } from "../standing-rules/user-turn-read";
import { taskChainResources } from "./chain";
import { CONVERSATION_LEDGER_ID, conversationLedgerResources, conversationLedgerAt } from "./ledger";
import { conversationBoardStateSchema, settleTakenNotice } from "./task-settled";
import { noteTaskEndingRead, taskEndingReadsStateSchema } from "./task-ending-read";
import { ENDING_FOR_THE_MODEL, resultLineOf, writeResultLine } from "./result-line";

/** One task that finished while the turn ran, as {@link takeFinishedTasks} hands it back. */
const finishedTaskSchema = z.object({
  taskId: z.string(),
  /** How it ended. */
  ending: z.enum(["completed", "errored", "cancelled"]),
  /** The delegate it went to, under whose name the line was said. */
  worker: z.string().optional(),
  /** The line said in the conversation: the task, how it ended, and what came back. */
  line: z.string()
});

export type FinishedTask = z.infer<typeof finishedTaskSchema>;

/**
 * Whether the take hands `notice` over: an ending the queued handling would
 * deliver to the turn (`decideNotice`: not a retry's board run, not a wait's
 * resume), for a task whose result goes to the filer.
 */
export function takesNotice(notice: TaskNotice, resultTo: string | undefined): boolean {
  return resultTo !== "conversation" && decideNotice(notice, "fixed").act === "line";
}

/**
 * Take the tasks this conversation filed whose endings haven't been heard yet
 * (usually ones that finished while the turn ran),
 * say each as a line under its delegate's name, and hand the lines back.
 * Empty outside a turn a user's own message started, and when nothing
 * finished. Input is ignored.
 */
export const takeFinishedTasks = taskSettledHook.handler({
  name: "workforce-take-finished-tasks",
  // Placed in the answer-again step, whose input it ignores; each raise below
  // is checked against the hook's own input.
  inputSchema: z.unknown(),
  outputSchema: z.array(finishedTaskSchema),
  sessionStateSchema: conversationBoardStateSchema,
  requestStateSchema: taskEndingReadsStateSchema,
  resources: { ...conversationLedgerResources, ...taskChainResources },
  // A notice this turn takes is settled here, so this handler is a placement
  // of `taskSettled`, and raises it once per notice it takes.
  execute: async (_input, ctx, { fills, hook }): Promise<FinishedTask[]> => {
    if (!isUserTurn(ctx)) return [];
    const ref = await conversationLedgerAt(ctx);
    if (ref === undefined) return [];
    const finished: FinishedTask[] = [];
    // Rows this turn's snapshot shows still open or owing: an ending written
    // since is read committed, row by row. A row the snapshot shows ended and
    // acknowledged owes nothing new.
    for (const seen of ref.list()) {
      if (isTerminalStatus(seen.status) && !owesAnyNotice(seen)) continue;
      const row = await readCommittedTask(ref, seen.id);
      if (row === undefined) continue;
      for (const owed of owedNotices(row, CONVERSATION_LEDGER_ID)) {
        if (!takesNotice(owed, row.resultTo)) continue;
        const notice = await takeOwedNotice(ctx, owed);
        if (notice === undefined) continue;
        let first: boolean;
        try {
          // Before it is acknowledged, as the notice entry raises it: a fill
          // that fails (a report the intake didn't take) leaves it owed.
          const settled = taskSettledValue({ notice, task: row, boardId: CONVERSATION_LEDGER_ID, session: ctx.session.identity.id });
          for (const fill of fills) await hook(fill, settled);
          first = await settleTakenNotice(ctx, ref, row, notice);
        } catch (error) {
          // Left taken by this request: the queued copy takes it over after the turn.
          // eslint-disable-next-line no-console
          console.warn(
            `[workforce] Task "${row.id}"'s ending stays for after the turn:`,
            error instanceof Error ? error.message : error
          );
          continue;
        }
        if (!first) continue;
        // The answer again reads the ending as its getTask read (FIX-2345).
        await noteTaskEndingRead(ctx, ref, row, notice);
        const line = noticeText(notice, row);
        // Its line for an app to draw (FIX-2848 D1); the message is then the model's only.
        const result = resultLineOf(notice, row, line);
        ctx.emit.message(line, {
          ...(row.assignee !== undefined ? { agentName: row.assignee } : {}),
          metadata: noticeMetadata(notice, row),
          ...(result !== undefined ? { itemVisibility: ENDING_FOR_THE_MODEL } : {})
        });
        if (result !== undefined) writeResultLine(ctx, result);
        finished.push({
          taskId: row.id,
          ending: notice.ending as FinishedTask["ending"],
          ...(row.assignee !== undefined ? { worker: row.assignee } : {}),
          line
        });
      }
    }
    return finished;
  }
});

/** What {@link finishedTasksAnswerAgain} is built with. */
export interface FinishedTasksAnswerAgainOptions {
  /**
   * What the worker is told when tasks finished while it answered, from the
   * lines the take said. Default: the lines, and to use them in its answer.
   */
  readonly message?: (finished: readonly FinishedTask[]) => string;
}

/**
 * The default message: which tasks finished, and what to do with them. Their
 * results are the `getTask` reads the turn is handed just before it, so it
 * names each task without its result.
 */
function finishedMessage(finished: readonly FinishedTask[]): string {
  return [
    "These tasks you handed out finished while you answered; their getTask reads are just above:",
    finished.map((task) => `- ${task.taskId}${task.worker !== undefined ? ` (${task.worker})` : ""}: ${task.ending}`).join("\n"),
    "Use their results now: answer again, building on what you already said."
  ].join("\n\n");
}

/**
 * The pre-built source for the agent flow's `answerAgain`: take what finished
 * ({@link takeFinishedTasks}), then turn the lines into the message the worker
 * answers again about. `{}` when nothing finished, so the step answers no
 * more. `answerAgain: true` is this with its default message.
 */
export function finishedTasksAnswerAgain(options: FinishedTasksAnswerAgainOptions = {}): BlockDefinition<any, any> {
  const toMessage = handler({
    name: "workforce-finished-tasks-message",
    inputSchema: z.array(finishedTaskSchema),
    outputSchema: z.object({ message: z.string().optional() }),
    execute: (finished) => (finished.length === 0 ? {} : { message: (options.message ?? finishedMessage)(finished) })
  });
  return sequencer({ name: "workforce-answer-again-finished-tasks", inputSchema: z.unknown() }).step(takeFinishedTasks).step(toMessage);
}

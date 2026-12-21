// FIX-3300; FIX-3318; FIX-3311; into is checked on the named session's own record (BP-031).
/**
 * `askSession`: the tool a worker's model puts a quick question to another
 * worker with, and waits for the answer in the same turn.
 *
 * The question goes on the pair's message board, or on the board
 * a session named by `into` carries, checked on that session's own record,
 * not on the caller's word. Its sender waits on the wait gate (`./wait-for-reply`), never on
 * a stop for the user, so the Inbox never lists it. The answering turn runs in
 * the recipient's session on the board, which offers no tool that files,
 * delegates or puts a question to anyone; its final text is the answer
 * (`./message-received-entry`). It always has a time limit, the call's
 * `deadline` or the host's default, and answers `no_answer` at it.
 *
 * Refused by name, before anything is written: from a turn on a pair's
 * message board (an answering turn), or one in a workgroup's session that is
 * answering a question its sender waits on, so no chain or cycle of waits
 * forms; a turn in a workgroup's session that a tell or a task started may
 * ask another worker in it; a second
 * wait in the same turn (`one_wait_per_turn`, shared with `askUser`); an
 * `into` that names no session on a board, or one `to` doesn't work in.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { releaseTurnWait, takeTurnWait } from "@flow-state-dev/orchestration/internal";
import { z } from "zod";
import { conversationLedgerResources } from "../conversation-board/ledger";
import type { WorkerInstallation } from "../workers/installation";
import { messageTurnStateSchema, RECEIVED_MESSAGE_ID_STATE } from "./hop";
import { SESSION_QUESTION_TOOL } from "./keys";
import { writeSentLine, type SentMessageValue } from "./line-values";
import { messageBoardOfState, onMessageBoard, workgroupOfSession } from "./message-board";
import { MAX_MESSAGE_CHARS, messageLogOf, workerMessagesResources } from "./message-log";
import { checkTargetSession, type MessageTarget } from "./message-target";
import { sendAndWaitForReply, type WaitOutcome } from "./wait-for-reply";

/** What the model passes. Strict: nothing else is taken. */
const sessionQuestionInputSchema = z
  .object({
    to: z.string().min(1).describe("The worker to put the question to: its id, as the list below names it."),
    prompt: z.string().max(MAX_MESSAGE_CHARS).regex(/\S/, "say something").describe("The question, with what the worker needs to answer it."),
    into: z
      .string()
      .min(1)
      .optional()
      .describe("Only when you were given one: the id of a session on a message board (a workgroup's) to put the question on. Leave it out for the board you share with that worker."),
    deadline: z.number().int().positive().optional().describe("How long to wait, in milliseconds. The app's default when left out.")
  })
  .strict();

const sessionQuestionOutputSchema = z.union([
  z.object({ status: z.literal("answered"), sent: z.string(), answer: z.string() }),
  z.object({ status: z.literal("no_answer"), sent: z.string() }),
  z.object({ ok: z.literal(false), error: z.string() })
]);

/** The tool's description, before the list of workers. */
export const SESSION_QUESTION_DESCRIPTION =
  "Put a quick question to another worker on your team and wait for its answer in this turn. The question goes on the " +
  "message board you share with that worker, and its answer comes back as this tool's result " +
  '({ status: "answered", answer }). The worker answers in one turn that can\'t file tasks, delegate or put questions to ' +
  "anyone. Anything that takes a teammate's work (finding a fact, a lookup, research, a draft) is a task: file it with " +
  'createTask, and its result reaches you when it ends. If no answer comes by the deadline you get { status: "no_answer" }, ' +
  "and a later answer waits on your board with that worker. One question at a time per turn. A question only the user " +
  "can answer goes to askUser.";

/** Whether the running turn is on a pair's message board, where every turn answers and puts no question. */
export function onPairMessageBoard(ctx: Pick<BlockContext, "session">): boolean {
  return onMessageBoard(ctx) && workgroupOfSession(ctx) === undefined;
}

/** Whether the running turn is on a message board, answering a message its sender waits on. */
export async function answersWaitedQuestion(ctx: BlockContext): Promise<boolean> {
  const heard = ctx.request?.state?.[RECEIVED_MESSAGE_ID_STATE];
  if (messageBoardOfState(ctx.session.state) === undefined || typeof heard !== "string") return false;
  return (await messageLogOf(ctx).getOptional(heard))?.state.deadlineAt !== undefined;
}

/**
 * The line a call's outcome writes: its answer, or why it has none. A deadline with no answer is
 * `running` on the line, drawn as a waited message's always was, and `no_answer` in the tool's result.
 */
function lineWait(outcome: Exclude<WaitOutcome, { ok: false }>): NonNullable<SentMessageValue["wait"]> {
  if (outcome.status === "answered") return { status: "answered", reply: outcome.reply };
  if (outcome.status === "failed") return { status: "failed", error: outcome.error };
  return { status: "running" };
}

/**
 * The `askSession` tool, for a worker's turns. Only {@link defineTellMixin}'s
 * mixin composes it, and leaves it off a turn on a message board.
 *
 * @param flowKind The flow the asking session runs on.
 * @param description The tool's text: {@link SESSION_QUESTION_DESCRIPTION}, and the mixin adds who it can reach.
 * @param refuses `tell`'s: why the running turn sends nothing, or `undefined` when it may. A question
 *   carries what it asks to another worker as a message does, so the same turns send none.
 */
export function defineSessionQuestionTool(
  installation: WorkerInstallation,
  flowKind: string,
  description = SESSION_QUESTION_DESCRIPTION,
  refuses?: (ctx: BlockContext) => string | undefined
) {
  return handler({
    name: SESSION_QUESTION_TOOL,
    description,
    inputSchema: sessionQuestionInputSchema,
    outputSchema: sessionQuestionOutputSchema,
    requestStateSchema: messageTurnStateSchema,
    resources: { ...installation.resources, ...workerMessagesResources, ...conversationLedgerResources },
    execute: async (input, ctx: BlockContext) => {
      const line: SentMessageValue = { to: input.into === undefined ? input.to : { session: input.into }, text: input.prompt };
      const refuse = (error: string) => {
        writeSentLine(ctx, { ...line, refused: error });
        return { ok: false as const, error };
      };
      // An answering turn waits on no one: no chain of waits, and no cycle. On a pair's board every
      // turn answers; in a workgroup's session, only one a waited question started (FIX-3311).
      if (onPairMessageBoard(ctx) || (await answersWaitedQuestion(ctx))) {
        return refuse(
          "answering_turn: this turn is on a message board, answering another worker, so it can't wait on a third. " +
            "Answer from what you know, or say you don't know. Nothing was sent."
        );
      }
      const refused = refuses?.(ctx);
      if (refused !== undefined) return refuse(refused);
      let to: MessageTarget = input.to;
      if (input.into !== undefined) {
        const checked = await checkTargetSession(ctx, installation, input.into, { session: true });
        if (!checked.ok) return refuse(checked.error);
        if (checked.target.board === undefined) {
          return refuse(`not_on_a_board: session "${input.into}" is on no message board, so a question can't go there. Leave into out. Nothing was sent.`);
        }
        if (checked.target.worker.id !== input.to) {
          return refuse(`not_that_worker: session "${input.into}" is ${checked.target.worker.id}'s, not ${input.to}'s. Nothing was sent.`);
        }
        to = { session: input.into };
      }
      if (takeTurnWait(ctx, undefined) !== undefined) {
        return refuse("one_wait_per_turn: this turn already waits on an answer. Wait for it, then ask again. Nothing was sent.");
      }
      // Given back however the call ends, a throw included, so the turn may ask again; a park's
      // replay takes it again.
      let outcome: WaitOutcome;
      try {
        writeSentLine(ctx, { ...line, wait: { status: "waiting" } });
        outcome = await sendAndWaitForReply(
          ctx,
          installation,
          flowKind,
          { to, text: input.prompt, ...(input.deadline === undefined ? {} : { deadline: input.deadline }) },
          SESSION_QUESTION_TOOL
        );
      } finally {
        releaseTurnWait(ctx);
      }
      if ("ok" in outcome) return refuse(outcome.error);
      writeSentLine(ctx, { ...line, messageId: outcome.sent, wait: lineWait(outcome) });
      if (outcome.status === "answered") return { status: "answered" as const, sent: outcome.sent, answer: outcome.reply };
      if (outcome.status === "failed") return { ok: false as const, error: outcome.error };
      return { status: "no_answer" as const, sent: outcome.sent };
    }
  });
}

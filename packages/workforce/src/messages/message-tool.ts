// FIX-1989; FIX-2160; FIX-3299; FIX-3300.
/**
 * `tell`: the tool a worker's model lets another worker know something
 * with, as one mixin a worker turn composes. News, not work and not a
 * question: no task, no delegate, no result and no reply owed.
 *
 * Its input is strict (`to`, `text`, `inReplyTo`, `userVisible`), so a tell can't name a
 * hop count, and a session only as a target the server checks. A key naming
 * its sender (`from`, `sender`, `fromSession`) is refused by name.
 * A tell to a worker by id goes where the recipient's flow picks: by default
 * its conversation with the user when `userVisible`, the pair's message board
 * otherwise.
 * The reply request and the wait a message once took are refused by name,
 * pointing at a task for work. A teammate that wants to answer tells back,
 * which wakes this worker. Its description lists who the worker can tell,
 * read before each model call: the roster's workers that have a conversation,
 * by id and description.
 *
 * The same mixin carries `askSession` (`./session-question`), a question to
 * another worker whose answer comes back in the turn, off a turn on a message
 * board.
 */
import { defineMixin, handler, sequencer } from "@flow-state-dev/core";
import { canHoldWait } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { WorkerInstallation } from "../workers/installation";
import { WORKER_ID_STATE_KEY } from "../workers/keys";
import { messageTurnStateSchema, RECEIVED_MESSAGE_ID_STATE } from "./hop";
import { SENDS_MESSAGES_MARK, TELL_TOOL } from "./keys";
import { writeSentLine } from "./line-values";
import { MAX_MESSAGE_CHARS, messageLogOf, workerMessagesResources } from "./message-log";
import { conversationLedgerResources } from "../conversation-board/ledger";
import { sendMessage, type ChainPause } from "./send-message";
import { defineLoopCheck, loopCheckDue } from "./loop-check";
import { messageLimitsOf } from "./message-limits";
import { workerRecipients } from "./recipients";
import { onMessageBoard } from "./message-board";
import { defineSessionQuestionTool, SESSION_QUESTION_DESCRIPTION } from "./session-question";

/** The longest description the list quotes for one worker. */
const MAX_DESCRIPTION = 160;

// FIX-3299.
/** The options a tell once took, refused by name: a tell wants no reply, and nothing waits on it. */
const RETIRED_TELL_OPTIONS = ["replyRequested", "wait", "deadline"] as const; // retired-name-refusal

// FIX-3318.
/**
 * The keys that would name a message's sender, refused by name: the server
 * says who sent it, from the session's own worker. Refused rather
 * than dropped, so a model signing as someone else is told, and nothing is sent.
 */
const SENDER_KEYS = ["from", "sender", "fromSession"] as const;

const tellFields = {
  to: z
    .union([
      z.string().min(1),
      z.object({ task: z.string().min(1) }).strict(),
      z.object({ session: z.string().min(1) }).strict()
    ])
    .describe(
      "Who to tell: a worker's id, as the list below names it; { task: id } for the session that works a task; " +
        "or { session: id } for one of the user's conversations, when the user gives you its id."
    ),
  // Something other than blank space: the send refuses a blank message too.
  text: z.string().max(MAX_MESSAGE_CHARS).regex(/\S/, "say something").describe("What to tell them."),
  inReplyTo: z
    .string()
    .min(1)
    .optional()
    .describe("When this answers a message you were told, that message's id (it starts msg_). Leave it out to start a new one."),
  userVisible: z
    .boolean()
    .optional()
    .describe(
      "true when the user should see this: work the worker must take up with the user (\"plan this with the user\"), or " +
        "anything it needs the user for. It lands in that worker's conversation with the user instead of your board. Only for " +
        "a worker by id; leave it out for news between workers."
    )
};

/**
 * What the model passes. Strict but for the retired options, which reach the
 * tool to be refused by name: any other key is refused here.
 */
export const tellInputSchema = z
  .object(tellFields)
  .passthrough()
  .superRefine((input, ctx) => {
    const named = [...RETIRED_TELL_OPTIONS, ...SENDER_KEYS] as readonly string[];
    const unknown = Object.keys(input).filter((key) => !(key in tellFields) && !named.includes(key));
    if (unknown.length > 0) ctx.addIssue({ code: z.ZodIssueCode.unrecognized_keys, keys: unknown });
  });

/** Why a tell naming a retired option is refused, or `undefined` when it names none. */
function retiredOptionRefusal(input: Record<string, unknown>): string | undefined {
  const named = RETIRED_TELL_OPTIONS.filter((key) => input[key] !== undefined);
  if (named.length === 0) return undefined;
  return (
    `tell_wants_no_reply: ${TELL_TOOL} takes no ${named.join(" or ")}. A tell is news: it wants no reply and nothing waits on it. ` +
    "For work a teammate can do (a fact to find, a lookup, copy to draft), file a task on them with createTask: its result comes back to you when it ends. " +
    "Nothing was sent."
  );
}

/** Why a tell naming its own sender is refused, or `undefined` when it names none. */
function senderKeyRefusal(input: Record<string, unknown>): string | undefined {
  const named = SENDER_KEYS.filter((key) => input[key] !== undefined);
  if (named.length === 0) return undefined;
  return (
    `sender_is_the_server: ${TELL_TOOL} takes no ${named.join(" or ")}. The server says who sent a message: you, ` +
    "from this session. Nothing was sent."
  );
}

const tellOutputSchema = z.union([z.object({ sent: z.string() }), z.object({ ok: z.literal(false), error: z.string() })]);

const BASE_DESCRIPTION =
  "Tell another worker on your team something it should know: news, an FYI, a heads-up, a change of plan. It goes on " +
  "the message board you share with that worker, where both of you read what each said, and wakes it. When the user " +
  "should see it (work to plan or do with the user), set userVisible: it lands in that worker's conversation with the user. A tell wants no reply, and nothing waits on it: if the worker has something " +
  "to say back, it tells you, which wakes you. A tell never carries work. Anything a teammate can do (find a fact, look " +
  "something up, draft or tighten copy) is a task for them: file it with createTask, and its result comes back to you " +
  "when the task ends. Ask the user only what no teammate or tool can answer. To answer a message you were told, pass its " +
  "id as inReplyTo. To tell the session working a task, send to { task: id }: it lands there after its current turn, " +
  "and doesn't change the task. To reach a conversation the user named, send to { session: id }. " +
  "If you have consultSessionHistory, a question about what a conversation already holds goes there instead: it " +
  "reads without waking anyone.";

/** Who the running worker can message, as a description's list: every roster worker the send would take, or `undefined` for none. */
async function recipientsList(ctx: BlockContext, installation: WorkerInstallation, self: string): Promise<string | undefined> {
  const { messageable } = await workerRecipients(ctx, installation, self);
  const listed = messageable.map((worker) => {
    const description = (worker.description ?? "").replace(/\s+/g, " ").trim();
    const short = description.length > MAX_DESCRIPTION ? `${description.slice(0, MAX_DESCRIPTION - 1)}…` : description;
    return `- ${worker.id}${short === "" ? "" : `: ${short}`}`;
  });
  return listed.length === 0 ? undefined : listed.join("\n");
}

/** Whether the running turn is on a message board, answering a message its sender waits on. */
async function answersWaitedQuestion(ctx: BlockContext): Promise<boolean> {
  const heard = ctx.request?.state?.[RECEIVED_MESSAGE_ID_STATE];
  if (!onMessageBoard(ctx) || typeof heard !== "string") return false;
  return (await messageLogOf(ctx).getOptional(heard))?.state.deadlineAt !== undefined;
}

/**
 * The mixin: `tell` on every turn of a session that runs a
 * worker but one answering a question its sender waits on, and `askSession`
 * beside it on every turn but one on a message board, where the host can hold
 * a wait. `controlTools`, so a worker's `tools:` line doesn't fence it out.
 *
 * @param flowKind The flow the sessions run on: where an answer comes back. Read per call.
 * @param refuses Why the running turn sends nothing, or `undefined` when it may:
 *   read server-side on every send and every `askSession`, before anything is written.
 */
export function defineTellMixin(installation: WorkerInstallation, flowKind: () => string, refuses?: (ctx: BlockContext) => string | undefined) {
  // FIX-3159.
  /** The send itself, once the loop check has had its say. */
  const send = handler({
    name: `${TELL_TOOL}-send`,
    inputSchema: tellInputSchema,
    outputSchema: tellOutputSchema,
    requestStateSchema: messageTurnStateSchema,
    // The conversation ledger finds a `{ task }` target's row by id (FIX-2160).
    resources: { ...installation.resources, ...workerMessagesResources, ...conversationLedgerResources },
    execute: async (input, ctx) => {
      const { to, text, inReplyTo, userVisible } = input;
      const message = { to, text, ...(inReplyTo === undefined ? {} : { inReplyTo }) };
      // The send's line, refused ones included (FIX-2848 D1).
      const refuse = (error: string, paused?: ChainPause) => {
        writeSentLine(ctx, { ...message, refused: error, ...(paused === undefined ? {} : { paused }) });
        return { ok: false as const, error };
      };
      const forged = senderKeyRefusal(input);
      if (forged !== undefined) return refuse(forged);
      const retired = retiredOptionRefusal(input);
      if (retired !== undefined) return refuse(retired);
      const refused = refuses?.(ctx);
      if (refused !== undefined) return refuse(refused);
      const sent = await sendMessage(ctx, installation, flowKind(), { ...message, ...(userVisible === undefined ? {} : { userVisible }) }, TELL_TOOL);
      if (!sent.ok) return refuse(sent.error, sent.paused);
      writeSentLine(ctx, { ...message, messageId: sent.id });
      return { sent: sent.id };
    }
  });
  /**
   * The tool: the loop check on the chain's latest full window when it has no verdict yet, then the send.
   * Built when a turn asks for it, so the check's model is the hire's: a prebuilt flow defines this
   * mixin before `hireWorkforce` installs its limits.
   */
  const toolWith = (description: string) =>
    sequencer({ name: TELL_TOOL, description, inputSchema: tellInputSchema, outputSchema: tellOutputSchema })
      .step(loopCheckDue)
      .tapIf(
        (step: { due: unknown }) => step.due !== null,
        (step: { due: unknown }) => step.due,
        defineLoopCheck(messageLimitsOf(installation).check.model)
      )
      .step(send.connectInput((_step: unknown, ctx) => tellInputSchema.parse(ctx.parent?.input)));
  // One block per distinct list, so a roster that doesn't change keeps one; askSession's built alike (FIX-3300).
  const built = new Map<string, ReturnType<typeof toolWith>>();
  const questions = new Map<string, ReturnType<typeof defineSessionQuestionTool>>();
  const mixin = defineMixin({
    name: "workerMessages",
    resources: { ...workerMessagesResources },
    presets: {
      tools: {
        controlTools: async (ctx: BlockContext) => {
          const self = ctx.session.state?.[WORKER_ID_STATE_KEY];
          if (typeof self !== "string") return [];
          // A turn answering a question its sender waits on has one output, its final text: a tell
          // besides it would start another exchange (FIX-3300).
          if (await answersWaitedQuestion(ctx)) return [];
          const list = await recipientsList(ctx, installation, self);
          const description = BASE_DESCRIPTION + (list === undefined ? "\n\nNo other worker on your roster can be told anything now." : `\n\nWorkers you can tell:\n${list}`);
          let tool = built.get(description);
          if (tool === undefined) {
            if (built.size > 64) built.clear();
            tool = toolWith(description);
            built.set(description, tool);
          }
          // A turn on a message board answers; it puts no question to anyone. A host that can't hold a
          // wait would refuse every question `wait_unavailable`, so it isn't offered there (FIX-3300).
          if (list === undefined || onMessageBoard(ctx) || !canHoldWait(ctx)) return [tool];
          const questionText = `${SESSION_QUESTION_DESCRIPTION}\n\nWorkers you can put a question to:\n${list}`;
          let question = questions.get(questionText);
          if (question === undefined) {
            if (questions.size > 64) questions.clear();
            question = defineSessionQuestionTool(installation, flowKind(), questionText, refuses);
            questions.set(questionText, question);
          }
          // No loop check, unlike tell: one question per turn, a time limit, and an answering turn that
          // can put no question on, so questions can't run a loop; each still pays its place in the chain.
          return [tool, question];
        }
      },
      default: ["tools"]
    }
  });
  // The hire reads it: a flow that offers the tool must carry the pass that resends (FIX-2271).
  (mixin as unknown as Record<symbol, true>)[SENDS_MESSAGES_MARK] = true;
  return mixin;
}

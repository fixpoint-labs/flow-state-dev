// FIX-3459.
/**
 * A question a worker put to the user outside a task (`askUser`), and the user
 * no longer needs it: the worker sees what still waits, and can withdraw it.
 *
 * A turn stopped for its user stays out of the turns that run meanwhile, and
 * its question is no task, so without this a worker told "never mind, close
 * that" finds nothing open. On a turn the user's own message started, while a
 * question of this conversation waits, the context lists it and
 * `cancelQuestion` is offered. A task's ending, a teammate's message or a
 * schedule never offers it.
 *
 * The questions are read from the store, for this session of the signed-in
 * user, and named by a short id: one from anywhere else is refused, whatever the model passes. Only
 * questions: an approval is ended by its No, and a question that holds a task
 * ends with the task. The stop is resolved `cancelled`, under the fence every
 * answer takes, so an answer that came first wins.
 */
import { defineMixin, handler } from "@flow-state-dev/core";
import { requestHostOf } from "@flow-state-dev/core/internal";
import type { BlockContext, PendingUserSuspension } from "@flow-state-dev/core/types";
import { z } from "zod";
import { isUserTurn } from "../standing-rules/user-turn-read";

/**
 * What a worker calls a question by: the end of its id. A model copying the
 * whole id sometimes drops a character, and then nothing is cancelled.
 */
const SHORT_ID = 6;
const shortId = (stop: PendingUserSuspension): string => stop.suspensionId.slice(-SHORT_ID);

/** The waiting questions as the worker reads them, one a line. */
const listed = (waiting: readonly PendingUserSuspension[]): string => waiting.map((stop) => `- ${shortId(stop)}: ${stop.message.replace(/\s+/g, " ")}`).join("\n");

/** The questions of this session that wait on its user, oldest first. */
async function waitingQuestions(ctx: BlockContext, flowKind: string): Promise<PendingUserSuspension[]> {
  const host = requestHostOf(ctx);
  if (host?.sessions === undefined || host.resumeWait === undefined) return [];
  const found: PendingUserSuspension[] = [];
  let page = await host.sessions.userSuspensions({ flowKinds: [flowKind] });
  for (;;) {
    found.push(...page.suspensions.filter((stop) => stop.sessionId === ctx.session.identity.id && stop.kind === "input"));
    if (!page.more || page.next === undefined) return found;
    page = await host.sessions.userSuspensions({ flowKinds: [flowKind], after: page.next });
  }
}

/** The mixin for a worker turn's `uses`, on a worker flow of `flowKind`. */
export function defineQuestionWithdrawal(flowKind: () => string) {
  const withdraw = handler({
    name: "cancelQuestion",
    description:
      "Cancel a question you asked the user that still waits on them, when they say it is no longer needed. " +
      "Pass its id from your list of waiting questions. It leaves their Inbox, unanswered.",
    inputSchema: z.object({ id: z.string().describe("The question's id, as your list of waiting questions gives it.") }).strict(),
    outputSchema: z.union([z.object({ ok: z.literal(true), cancelled: z.string() }), z.object({ ok: z.literal(false), error: z.string() })]),
    execute: async ({ id }, ctx) => {
      const waiting = await waitingQuestions(ctx, flowKind());
      const named = waiting.filter((one) => shortId(one) === id);
      // Two questions that share a short id: cancelling either could be the wrong one.
      const stop = named.length === 1 ? named[0] : undefined;
      const resumed = stop && (await requestHostOf(ctx)?.resumeWait?.({ suspension: { requestId: stop.requestId, suspensionId: stop.suspensionId }, outcome: { cancelled: true } }));
      if (stop === undefined || resumed === undefined) {
        return { ok: false as const, error: `no_such_question: no question "${id}" of yours waits on the user in this conversation. Nothing was cancelled.${waiting.length === 0 ? "" : ` What waits:\n${listed(waiting)}`}` };
      }
      return resumed.ok ? { ok: true as const, cancelled: stop.message } : { ok: false as const, error: `${resumed.refused}: ${resumed.detail}` };
    }
  });

  return defineMixin({
    name: "questionWithdrawal",
    presets: {
      withdrawal: {
        context: async (_input, ctx) => {
          const waiting = isUserTurn(ctx) ? await waitingQuestions(ctx, flowKind()) : [];
          if (waiting.length === 0) return undefined;
          return (
            "Questions you asked the user earlier in this conversation that still wait for their answer. They are not tasks, so listTasks doesn't show them. " +
            "When the user says one is no longer needed, or tells you to close it, cancel it with cancelQuestion:\n" +
            listed(waiting)
          );
        },
        controlTools: async (ctx) => (isUserTurn(ctx) && (await waitingQuestions(ctx, flowKind())).length > 0 ? [withdraw] : [])
      },
      default: ["withdrawal"]
    }
  });
}

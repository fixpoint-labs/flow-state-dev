// FIX-3459.
/**
 * A question a worker put to the user outside a task (`askUser`), and the user
 * no longer needs it: the worker sees what still waits, and can withdraw it.
 *
 * A turn stopped for its user stays out of the turns that run meanwhile, and
 * its question is no task, so without this a worker told "never mind, close
 * that" finds nothing open. On a turn the user's own message started, while a
 * question of this conversation waits, the context lists it and
 * `withdrawQuestion` is offered. A task's ending, a teammate's message or a
 * schedule never offers it.
 *
 * The questions are read from the store, for this session of the signed-in
 * user: an id from anywhere else is refused, whatever the model passes. Only
 * questions: an approval is ended by its No, and a question that holds a task
 * ends with the task. The stop is resolved `cancelled`, under the fence every
 * answer takes, so an answer that came first wins.
 */
import { defineMixin, handler } from "@flow-state-dev/core";
import { requestHostOf } from "@flow-state-dev/core/internal";
import type { BlockContext, PendingUserSuspension } from "@flow-state-dev/core/types";
import { z } from "zod";
import { isUserTurn } from "../standing-rules/user-turn-read";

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
    name: "withdrawQuestion",
    description:
      "Withdraw a question you asked the user that still waits on them, when they say it is no longer needed. " +
      "Pass its id from your list of waiting questions. It leaves their Inbox, unanswered.",
    inputSchema: z.object({ id: z.string().min(1).describe("The question's id, as your list of waiting questions gives it.") }).strict(),
    outputSchema: z.union([z.object({ ok: z.literal(true), withdrawn: z.string() }), z.object({ ok: z.literal(false), error: z.string() })]),
    execute: async ({ id }, ctx) => {
      const stop = (await waitingQuestions(ctx, flowKind())).find((one) => one.suspensionId === id);
      const resumed = stop && (await requestHostOf(ctx)?.resumeWait?.({ suspension: { requestId: stop.requestId, suspensionId: id }, outcome: { cancelled: true } }));
      if (stop === undefined || resumed === undefined) {
        return { ok: false as const, error: `no_such_question: no question "${id}" of yours waits on the user in this conversation. Nothing was withdrawn.` };
      }
      return resumed.ok ? { ok: true as const, withdrawn: stop.message } : { ok: false as const, error: `${resumed.refused}: ${resumed.detail}` };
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
            "When the user says one is no longer needed, or tells you to close it, withdraw it with withdrawQuestion:\n" +
            waiting.map((stop) => `- ${stop.suspensionId}: ${stop.message.replace(/\s+/g, " ")}`).join("\n")
          );
        },
        controlTools: async (ctx) => (isUserTurn(ctx) && (await waitingQuestions(ctx, flowKind())).length > 0 ? [withdraw] : [])
      },
      default: ["withdrawal"]
    }
  });
}

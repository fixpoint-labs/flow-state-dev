/**
 * How the rest of the team asks about the costs: this plugin's own teammate runs on this plugin's own flow.
 * Whatever it is sent, a question, a message or a task, it answers with what was spent, written by code. It
 * has no model and no tool, and nothing here can change a budget, a price or a teammate's model.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskInputSchema, workerConfigSchema, workerFlow, workerMessagesResources, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { LISTED } from "../ui/listed";
import { pricesOf } from "../ui/rules";
import { priceResources, readDays, readList, readShown, resources as recordResources } from "./store";
import { spanMeant, spendInWords } from "./told";

const DAY = 86_400_000;
const line = z.object({ message: z.string() });
type Messages = { getOptional(id: string): Promise<{ readonly state: { readonly text: string } } | undefined> };

export const BOOKS = "budget-keeper-books";

/** The flow this plugin's teammate runs on. */
export const teammate = workerFlow((installation) => {
  const resources = { ...installation.resources, ...recordResources, ...priceResources };
  const answer = async (ctx: BlockContext, question: string): Promise<string> => {
    const now = Date.now();
    const span = spanMeant(question, now);
    const team = new Map((await installation.roster(ctx)).map((one) => [one.id, one.name ?? one.id]));
    const { own, budget } = readShown(ctx);
    const list = readList(ctx) ?? LISTED;
    const days = await readDays(ctx, (span.to - span.from) / DAY, span.to - DAY);
    const said = spendInWords({ days, span, now, prices: pricesOf(own, list), pricesOn: list.on, budget, nameOf: (worker) => team.get(worker) });
    ctx.emit.message(said);
    return said;
  };
  return {
    kind: BOOKS,
    configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
    session: installation.session(),
    resources,
    actions: {
      respond: {
        inputSchema: line.passthrough(),
        block: handler({ name: "answerAboutSpend", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => answer(ctx, message) }),
        userMessage: (sent: { message: string }) => sent.message,
      },
    },
    onTaskReceived: workerTaskEntry({
      name: BOOKS,
      block: handler({ name: "takeQuestion", inputSchema: z.object({ goal: z.string() }), outputSchema: z.string(), resources, execute: ({ goal }, ctx) => answer(ctx, goal) }),
      inputSchema: taskInputSchema(z.object({})),
    }),
    /** The question is read from the message log, because what a turn is handed has words for a model around it, which could name a day. */
    onMessageReceived: handler({
      name: "hearQuestion",
      inputSchema: line,
      outputSchema: z.string(),
      resources: { ...resources, ...workerMessagesResources },
      execute: async (_input, ctx) => {
        const id = (ctx.request.state as { workforceReceivedMessageId: string }).workforceReceivedMessageId;
        const row = await (ctx.resources as unknown as { workforceMessages: Messages }).workforceMessages.getOptional(id);
        return answer(ctx, row?.state.text ?? "");
      },
    }),
  };
});

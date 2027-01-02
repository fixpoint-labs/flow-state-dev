/**
 * How the team uses the library: this plugin's own teammate runs on this plugin's own flow. Whether a
 * question comes as a question or as a task, code looks it up and answers with what the user approved,
 * word for word. No model writes here, no tool is added to anyone, and nothing can change an answer.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { workerConfigSchema, workerFlow, workerTaskEntry } from "@flow-state-dev/workforce";
import { z } from "zod";
import { dayOf } from "../ui/rules";
import { held, resources } from "./store";
import { answerInWords } from "./words";

const look = (message: string, ctx: BlockContext): string => {
  const said = answerInWords(held(ctx).library.state, message, dayOf(new Date()));
  ctx.emit.message(said);
  return said;
};
const line = z.object({ message: z.string() });
const answer = handler({ name: "answerFromLibrary", inputSchema: line, outputSchema: z.string(), resources, execute: ({ message }, ctx) => look(message, ctx) });
const answerTask = handler({ name: "answerTaskFromLibrary", inputSchema: z.object({ goal: z.string() }), outputSchema: z.string(), resources, execute: ({ goal }, ctx) => look(goal, ctx) });

export const ANSWERS = "questionnaires-answers";

/** The flow this plugin's teammate runs on. */
export const asked = workerFlow((installation) => ({
  kind: ANSWERS,
  configSchema: workerConfigSchema().extend({ icon: z.string().optional(), color: z.string().optional() }),
  session: installation.session(),
  resources: { ...installation.resources, ...resources },
  actions: { respond: { inputSchema: line.passthrough(), block: answer, userMessage: (sent: { message: string }) => sent.message } },
  onTaskReceived: workerTaskEntry({ name: ANSWERS, block: answerTask }),
  onMessageReceived: answer,
}));

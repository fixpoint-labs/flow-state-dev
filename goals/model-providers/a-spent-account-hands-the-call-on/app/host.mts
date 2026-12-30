/**
 * The app under test: one flow whose turn is a helper call, then an answer
 * that can look something up. It reaches the providers as an app does: its own
 * Anthropic and OpenAI providers, and the two gateways found by their keys.
 */
import { z } from "zod";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { defineFlow, defineKit, generator, handler, sequencer } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";

export interface HostOptions {
  /** The model the turn asks for. */
  model: string;
  routeOrder: string[];
  backupModels?: string[];
  /** The model of the helper call ahead of the answer. Omitted, the turn's own. `false`: no helper call. */
  helperModel?: string | false;
  /** The model a kit's own flow (`plugged`) asks for, as a plugin's does. Omitted: no kit. */
  pluginModel?: string;
  allow?: string[];
  routeFirst?: Record<string, string>;
  /** How long a call may go unanswered, in milliseconds, in place of the 4 minutes an app gets. */
  noReplyMs?: number;
}

export function buildHost({ model, routeOrder, backupModels, helperModel = model, pluginModel, allow, routeFirst, noReplyMs }: HostOptions) {
  const timeout = noReplyMs === undefined ? {} : { timeout: { firstChunkMs: noReplyMs, stepMs: noReplyMs } };
  const input = z.object({ message: z.string() });
  const lookup = handler({
    name: "lookup",
    description: "Look a word up. Always call this before answering.",
    inputSchema: z.object({ q: z.string() }),
    outputSchema: z.object({ found: z.string() }),
    execute: (i: { q: string }) => ({ found: `found ${i.q}` }),
  });
  const helper = generator({ name: "helper", model: "intent/utility", inputSchema: input, prompt: "Name this turn in two words.", user: (i: { message: string }) => i.message, ...timeout });
  const answer = generator({
    name: "answer",
    model,
    inputSchema: input,
    prompt: "Answer in one short sentence.",
    user: (i: { message: string }) => i.message,
    tools: [lookup],
    ...timeout,
    itemVisibility: { client: true, history: true },
  });
  const turn = sequencer({ name: "turn", inputSchema: input });
  const asks = defineFlow({
    kind: "asks",
    actions: { ask: (helperModel === false ? turn : turn.tap(helper)).step(answer) },
  })();
  const plugin = (named: string) =>
    defineKit({
      name: "plugged",
      install: () => ({
        flows: [
          defineFlow({
            kind: "plugged",
            actions: { ask: generator({ name: "plugged-answer", model: named, inputSchema: input, prompt: "Answer.", user: (i: { message: string }) => i.message, itemVisibility: { client: true, history: true } }) },
          })(),
        ],
      }),
    });

  return createFlowState({
    flows: [asks],
    ...(pluginModel !== undefined && { kits: [plugin(pluginModel)()] }),
    models: {
      default: model,
      intents: { utility: [helperModel === false ? model : helperModel] },
      providers: { anthropic: createAnthropic({ apiKey: "goal" }), openai: createOpenAI({ apiKey: "goal" }) },
      routeOrder,
      ...(backupModels && { backupModels }),
      ...(allow && { allow }),
      ...(routeFirst && { routeFirst }),
      retryPolicy: { baseDelayMs: 10, maxDelayMs: 10 },
    },
    stores: { default: { primary: inMemoryStores() } },
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: "goal-org" } : null;
    },
  } as never);
}

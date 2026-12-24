/**
 * The mid-answer goal's flow, `answers`, and the host that serves it. Each
 * action is a generator on the real AI SDK adapter (`createAiSdkModelResolver`
 * over `@ai-sdk/openai`'s chat model), calling the goal's local model server
 * at `MODEL_URL`. The `reading` (`host` or `cli`) goes into every model id, so
 * the in-process run and the `fsdev run` of one leg count their calls apart.
 *
 * `GOAL_CONTROL=no-withdraw` builds each generator with a model that drops the
 * `step_reset` chunk: the step still starts again, but nothing takes the half
 * answer back.
 */
import { z } from "zod";
import { defineFlow, generator, handler } from "@flow-state-dev/core";
import { createAiSdkModelResolver, createFallbackModel } from "@flow-state-dev/core/models";
import { providerTool } from "@flow-state-dev/core";
import type { GeneratorModel } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createOpenAI } from "@ai-sdk/openai";

/** Runs of each tool, by `<tool>.<reading>`: a real side effect for "ran once". */
export const toolRuns = new Map<string, number>();
const ran = (key: string) => toolRuns.set(key, (toolRuns.get(key) ?? 0) + 1);

export function buildHost(reading: "host" | "cli", extra: Record<string, unknown> = {}) {
  const MODEL_URL = process.env.MODEL_URL ?? "";
  if (MODEL_URL === "") throw new Error("MODEL_URL names the goal's local model server");
  const noWithdraw = process.env.GOAL_CONTROL === "no-withdraw";
  const provider = createOpenAI({ baseURL: `${MODEL_URL}/v1`, apiKey: "goal" });
  const modelResolver = createAiSdkModelResolver((id: string) =>
    // A Responses API call finishes a tool call mid-stream; chat completions only at its end.
    id.startsWith("raninside") ? provider.responses(id) : provider.chat(id)
  );

  const dropReset = (model: GeneratorModel): GeneratorModel => ({
    ...model,
    streamStep: async function* (options) {
      for await (const chunk of model.streamStep!(options)) if (chunk.type !== "step_reset") yield chunk;
    },
  });
  /** The model a generator names: ids as an author writes them, or the control's wrapper. */
  const model = (...ids: string[]): string | string[] | GeneratorModel => {
    const full = ids.map((id) => `${id}.${reading}`);
    if (!noWithdraw) return full.length === 1 ? full[0]! : full;
    if (full.length === 1) return dropReset(modelResolver(full[0]!));
    return dropReset(
      createFallbackModel({
        groupName: "goal-fallback",
        models: full.map((id) => ({ modelId: id, model: modelResolver(id), providerName: "openai" })),
        retryPolicy: { maxAttemptsPerModel: 2, baseDelayMs: 1000, maxDelayMs: 10000 },
      })
    );
  };

  const lookup = (leg: string) => handler({
    name: "lookup",
    description: "Look a word up.",
    inputSchema: z.object({ q: z.string() }),
    outputSchema: z.object({ found: z.string() }),
    execute: (input: { q: string }) => {
      ran(`lookup.${leg}.${reading}`);
      return { found: `found ${input.q}` };
    },
  });
  const search = providerTool("web_search", provider.tools.webSearch({}));

  const input = z.object({ message: z.string() });
  const shown = { itemVisibility: { client: true, history: true } };
  const chat = (name: string, m: ReturnType<typeof model>, more: Record<string, unknown> = {}) =>
    generator({ name, model: m as never, history: true, inputSchema: input, prompt: "Answer in one sentence.", user: (i: { message: string }) => i.message, ...shown, ...more });

  const answers = defineFlow({
    kind: "answers",
    actions: {
      retry: chat("retry", model("retry")),
      "multi-step": chat("multi-step", model("multistep"), { tools: [lookup("multi-step")] }),
      twice: chat("twice", model("twice")),
      fatal: chat("fatal", model("fatal")),
      fallback: chat("fallback", model("failing", "answering")),
      "fallback-429": chat("fallback-429", model("limited", "answering429")),
      "tool-started": chat("tool-started", model("toolstarted"), { tools: [lookup("tool-started")] }),
      "ran-inside": chat("ran-inside", model("raninside"), { providerTools: [search] }),
      sources: chat("sources", model("sources")),
    },
  })();

  return createFlowState({
    flows: [answers],
    modelResolver,
    stores: { default: { primary: inMemoryStores() } },
    ...extra,
  } as never);
}

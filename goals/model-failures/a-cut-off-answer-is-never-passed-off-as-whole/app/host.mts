/**
 * The cut-off goal's flow, `replies`, and the host that serves it. Each action
 * is a generator on the real AI SDK adapter (`createAiSdkModelResolver` over
 * `@ai-sdk/anthropic`), calling the goal's local model server at `MODEL_URL`.
 * The `reading` (`host` or `cli`) goes into every model id, so the in-process
 * run and the `fsdev run` of one leg count their calls apart.
 *
 * `GOAL_CONTROL=finish-hidden` wraps each Anthropic model so that every
 * stream's finish reason is rewritten to `stop`, so FSD never hears
 * that a reply was cut off or stopped short.
 */
import { z } from "zod";
import { createAnthropic } from "@ai-sdk/anthropic";
import { defineFlow, generator, handler } from "@flow-state-dev/core";
import { createAiSdkModelResolver } from "@flow-state-dev/core/models";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";

/** Runs of each tool, by `<tool>.<reading>`: a real side effect for "ran once". */
export const toolRuns = new Map<string, number>();

/**
 * The control: the provider's model with every stream's finish reason
 * rewritten to `stop`, as AI SDK middleware would do it (`wrapStream`), done
 * on the model so the goal needs no direct dependency on `ai`.
 */
function finishHidden<M extends { doStream(options: unknown): PromiseLike<{ stream: ReadableStream<any> }> }>(model: M): M {
  const hidden = Object.create(model) as M;
  hidden.doStream = async (options: unknown) => {
    const result = await model.doStream(options);
    const hide = new TransformStream<any, any>({
      transform(part, controller) {
        controller.enqueue(part.type === "finish" ? { ...part, finishReason: { unified: "stop", raw: "end_turn" } } : part);
      },
    });
    return { ...result, stream: result.stream.pipeThrough(hide) };
  };
  return hidden;
}

export function buildHost(reading: "host" | "cli", extra: Record<string, unknown> = {}) {
  const MODEL_URL = process.env.MODEL_URL ?? "";
  if (MODEL_URL === "") throw new Error("MODEL_URL names the goal's local model server");
  const provider = createAnthropic({ baseURL: `${MODEL_URL}/v1`, apiKey: "goal" });
  const hidden = process.env.GOAL_CONTROL === "finish-hidden";
  const modelResolver = createAiSdkModelResolver((id: string) =>
    hidden ? finishHidden(provider(id)) : provider(id)
  );
  const model = (...ids: string[]) => {
    const full = ids.map((id) => `${id}.${reading}`);
    return full.length === 1 ? full[0]! : full;
  };

  const lookup = handler({
    name: "lookup",
    description: "Look a word up.",
    inputSchema: z.object({ q: z.string() }),
    outputSchema: z.object({ found: z.string() }),
    execute: (input: { q: string }) => {
      const key = `lookup.${reading}`;
      toolRuns.set(key, (toolRuns.get(key) ?? 0) + 1);
      return { found: `found ${input.q}` };
    },
  });

  const input = z.object({ message: z.string() });
  const chat = (name: string, m: string | string[], more: Record<string, unknown> = {}) =>
    generator({
      name,
      model: m as never,
      history: true,
      inputSchema: input,
      prompt: "Answer in one sentence.",
      user: (i: { message: string }) => i.message,
      itemVisibility: { client: true, history: true },
      ...more,
    });

  const replies = defineFlow({
    kind: "replies",
    actions: {
      "cut-once": chat("cut-once", model("cutonce")),
      "cut-twice": chat("cut-twice", model("cuttwice")),
      "multi-step": chat("multi-step", model("multistep"), { tools: [lookup] }),
      "cut-in-list": chat("cut-in-list", model("cutting", "answering")),
      length: chat("length", model("limit")),
      "content-filter": chat("content-filter", model("filter")),
      stop: chat("stop", model("whole")),
    },
  })();

  return createFlowState({
    flows: [replies],
    modelResolver,
    stores: { default: { primary: inMemoryStores() } },
    ...extra,
  } as never);
}

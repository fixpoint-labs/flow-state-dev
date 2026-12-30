/**
 * A tool call reads the same to the model on the next turn as it did when the
 * tool ran: history replays the text its `mapModelOutput` mapper gave then.
 */
import { defineFlow, generator, handler, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { GeneratorModel } from "@flow-state-dev/core/types";
import { z } from "zod";
import { expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

// `step`: the framework runs the tool between steps. `sdk`: the model runs it inside one `generate` call.
it.each(["step", "sdk"] as const)("replays a mapped tool result to the next turn as the model first read it (%s loop)", async (loop) => {
  const lookup = handler({
    name: "lookup",
    inputSchema: z.object({}),
    outputSchema: z.object({ rows: z.array(z.number()) }),
    execute: () => ({ rows: [1, 2, 3] }),
  }).mapModelOutput((output) => `${output.rows.length} rows`);

  const prompts: string[] = [];
  const model: GeneratorModel = {
    modelId: "model",
    async generate(options) {
      prompts.push(JSON.stringify(options.messages));
      if (prompts.length === 1) {
        const tool = options.tools![0]!;
        const output = await tool.execute!({}, { toolCallId: "c1" });
        prompts.push(JSON.stringify({ value: await tool.toModelOutput!(output) }));
      }
      return { text: "done", finishReason: "stop" };
    },
    ...(loop === "step"
      ? {
          async generateStep(options) {
            prompts.push(JSON.stringify(options.messages));
            return prompts.length === 1
              ? { toolCalls: [{ toolCallId: "c1", toolName: "lookup", args: {} }], finishReason: "tool-calls" }
              : { text: "done", finishReason: "stop" };
          },
        }
      : {}),
  };
  const chat = generator({
    name: "chat",
    inputSchema: z.string(),
    model,
    prompt: "p",
    history: true,
    tools: [lookup],
    itemVisibility: { client: true, history: true },
  });
  const flow = defineFlow({ kind: "tool-result-next-turn", actions: { run: chat } })();
  const stores = createInMemoryStores();
  for (const requestId of ["req_1", "req_2"]) {
    const result = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "run",
      input: "hi",
      requestId,
      userId: "user_1",
      sessionId: "sess_1",
      stores,
      runtimeConfig: {},
    });
    expect(result.error).toBeUndefined();
  }

  const [, sameTurn, nextTurn] = prompts;
  expect(sameTurn).toContain('"3 rows"');
  expect(nextTurn).toContain('"3 rows"');
  expect(nextTurn).not.toContain("[1,2,3]");
});

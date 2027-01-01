/**
 * `onProviderToolStart` on the AI SDK adapter: a job queue must know that a
 * `providerTools` entry ran before the entry can do anything, so it never runs
 * the same turn again. Real `generateText` and `streamText` over the SDK's mock
 * language model.
 */
import { expect, it } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { providerTool } from "../../src";
import { wrapAiSdkModel } from "../../src/models";

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 2, text: 2, reasoning: undefined }
};
const theCall = { type: "tool-call", toolCallId: "c1", toolName: "shell", input: "{}" } as const;
const finishReason = { unified: "tool-calls", raw: undefined } as const;

it.each(["generateStep", "streamStep"] as const)("is called before the tool runs, in %s", async (method) => {
  const order: string[] = [];
  const mock = new MockLanguageModelV3({
    doGenerate: async () => ({ content: [theCall], finishReason, usage, warnings: [] }),
    doStream: async () => ({
      stream: new ReadableStream({
        start(controller) {
          controller.enqueue(theCall);
          controller.enqueue({ type: "finish", finishReason, usage });
          controller.close();
        }
      })
    })
  });
  const shell = {
    description: "Run a command.",
    inputSchema: z.object({}),
    execute: () => {
      order.push("ran");
      return "done";
    }
  };
  const result = wrapAiSdkModel(mock)[method]!({
    messages: [{ role: "user", content: "go" }],
    providerTools: [providerTool("shell", shell)],
    onProviderToolStart: () => order.push("reported")
  });
  if (Symbol.asyncIterator in result) for await (const _ of result);
  else await result;

  expect(order).toEqual(["reported", "ran"]);
});

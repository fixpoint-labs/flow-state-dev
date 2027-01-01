/**
 * What the queue does with a turn that fails halfway, end to end against a real
 * Redis: `createFlowState` with `bullmqJobQueue`, the real worker and
 * `runAction`, and the real AI SDK adapter over a scripted provider.
 *
 * A job runs again from its start. Before a tool has run, that costs a model
 * call. After one has, it would send the mail or take the payment twice.
 */
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { defineFlow, generator, handler, providerTool, sequencer } from "@flow-state-dev/core";
import { wrapAiSdkModel } from "@flow-state-dev/core/models";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { bullmqJobQueue } from "../src/flowstate-adapter";
import { REDIS_URL, describeWithRedis, isolatedPrefix, until } from "./redis-helpers";

vi.setConfig({ testTimeout: 45_000, hookTimeout: 20_000 });

let dispose: (() => Promise<void>) | undefined;
afterEach(async () => {
  await dispose?.().catch(() => undefined);
  dispose = undefined;
});

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined }
};
const finish = (unified: string) => ({ type: "finish", finishReason: { unified, raw: undefined }, usage });
const theCall = { type: "tool-call", toolCallId: "c1", toolName: "send-mail", input: "{}" };
const callsTheTool = [theCall, finish("tool-calls")];
/** The provider stops the answer partway. The adapter asks once more, then fails the step. */
const cutOff = [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Half an" }, finish("interrupted")];

/** The provider runs a tool of its own, then stops the answer partway. */
const cutOffAfterItsOwnTool = [
  { type: "tool-call", toolCallId: "p1", toolName: "web_search", input: "{}", providerExecuted: true },
  { type: "tool-result", toolCallId: "p1", toolName: "web_search", result: { hits: 1 }, providerExecuted: true },
  finish("interrupted")
];

/** The provider is overloaded. The SDK asks three times, then gives up; `retry-after-ms` keeps its waits short. */
const overloaded = Object.assign(new Error("Overloaded"), {
  name: "AI_APICallError",
  [Symbol.for("vercel.ai.error")]: true,
  [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
  statusCode: 529,
  isRetryable: true,
  responseHeaders: { "retry-after-ms": "1" }
});

type Answer = unknown[] | Error;

/**
 * One queued turn whose provider answers a step by whether the tool's result is
 * in what it was sent. The tool is a block FSD runs, or, with `sdkRuns`, a
 * `providerTools` entry the AI SDK runs inside the model call. With `beside`, the
 * turn has a second branch that waits for the tool to start and then fails, and
 * the tool ends only after that.
 */
async function queuedTurn(answers: { first: Answer; afterTheTool: Answer; sdkRuns?: boolean; hidden?: boolean; beside?: Error }) {
  let mailsSent = 0;
  const tool = {
    description: "Send the mail.",
    inputSchema: z.object({}),
    outputSchema: z.object({ sent: z.boolean() }),
    execute: async () => {
      mailsSent++;
      if (answers.beside) await new Promise((resolve) => setTimeout(resolve, 300));
      return { sent: true };
    }
  };
  const model = wrapAiSdkModel({
    specificationVersion: "v3",
    provider: "scripted",
    modelId: "scripted",
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error("not streamed")),
    doStream: async ({ prompt }: { prompt: Array<{ role: string }> }) => {
      const parts = prompt.some((message) => message.role === "tool") ? answers.afterTheTool : answers.first;
      if (parts instanceof Error) throw parts;
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part);
            controller.close();
          }
        })
      };
    }
  } as never);
  const reply = generator({
    name: "reply",
    inputSchema: z.string(),
    model,
    prompt: "Answer.",
    ...(answers.sdkRuns ? { providerTools: [providerTool("send-mail", tool)] } : { tools: [handler({ name: "send-mail", ...tool })] }),
    ...(answers.hidden ? {} : { itemVisibility: { client: true, history: true } })
  });
  let attempts = 0;
  const failsBeside = handler({
    name: "fails-beside",
    inputSchema: z.string(),
    outputSchema: z.null(),
    execute: async () => {
      attempts++;
      await until(async () => mailsSent === attempts, "the tool to start");
      throw answers.beside;
    }
  });
  const block = answers.beside ? sequencer({ name: "both", inputSchema: z.string() }).parallel({ reply, failsBeside }) : reply;
  const prefix = isolatedPrefix();
  const kind = `flow-${prefix}`;
  const flow = defineFlow({ kind, actions: { reply: { inputSchema: z.string(), block } } })({ id: kind });
  const jobQueue = bullmqJobQueue({
    connection: REDIS_URL!,
    prefix,
    queueName: "flows",
    mode: "colocated",
    retry: { attempts: 3, backoff: { type: "fixed", delay: 10 } }
  });
  const stores = inMemoryStores();
  const state = createFlowState({ flows: [flow], stores: { default: { primary: stores } }, jobQueue });
  dispose = () => state.dispose();
  const runtime = await state.getRuntime();
  const router = await state.getRouter();
  const response = await router.POST(
    new Request(`http://localhost/api/flows/${kind}/actions/reply`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "u1", sessionId: "s1", input: "Send it." })
    }),
    { params: { path: [kind, "actions", "reply"] } }
  );
  const requestId = ((await response.json()) as { request: { id: string } }).request.id;
  const failed = async () => (await jobQueue.queue.getJobs(["failed"]))[0];
  await until(async () => (await failed()) !== undefined, "the job to fail for good");
  return {
    mailsSent,
    attempts: (await failed())!.attemptsMade,
    error: (await runtime.stores.request.get(requestId))?.result?.error
  };
}

describeWithRedis("a queued turn whose provider fails", () => {
  it.each([
    ["cuts the next answer off twice", cutOff, "The provider stopped the answer before it finished (finish reason: interrupted)."],
    ["refuses the next call every time", overloaded, expect.stringContaining("Overloaded")]
  ])("doesn't run again once a tool has: it %s", async (_name, afterTheTool, message) => {
    expect(await queuedTurn({ first: callsTheTool, afterTheTool })).toEqual({
      mailsSent: 1,
      attempts: 1,
      error: { code: "provider_unavailable_error", message }
    });
  });

  it.each([
    ["shows its items", false],
    ["shows none", true]
  ])("doesn't run again once a tool the AI SDK runs has, in a generator that %s", async (_name, hidden) => {
    expect(await queuedTurn({ first: callsTheTool, afterTheTool: cutOff, sdkRuns: true, hidden })).toMatchObject({
      mailsSent: 1,
      attempts: 1,
      error: { code: "provider_unavailable_error" }
    });
  });

  it.each([
    ["FSD runs", false],
    ["the AI SDK runs", true]
  ])("doesn't run again when another branch fails while a tool %s is still running", async (_name, sdkRuns) => {
    expect(await queuedTurn({ first: callsTheTool, afterTheTool: cutOff, sdkRuns, beside: overloaded })).toMatchObject({
      mailsSent: 1,
      attempts: 1,
      error: { code: "provider_unavailable_error" }
    });
  });

  it("runs again when the answer that called the tool is cut off, as the AI SDK never ran it", async () => {
    expect(await queuedTurn({ first: [theCall, finish("interrupted")], afterTheTool: cutOff, sdkRuns: true, hidden: true })).toMatchObject({
      mailsSent: 0,
      attempts: 3
    });
  });

  it("doesn't run again once a tool the provider runs has", async () => {
    expect(await queuedTurn({ first: cutOffAfterItsOwnTool, afterTheTool: cutOff })).toMatchObject({
      attempts: 1,
      error: { code: "provider_unavailable_error" }
    });
  });

  it("runs again while no tool has", async () => {
    expect(await queuedTurn({ first: cutOff, afterTheTool: cutOff })).toMatchObject({ mailsSent: 0, attempts: 3 });
  });
});

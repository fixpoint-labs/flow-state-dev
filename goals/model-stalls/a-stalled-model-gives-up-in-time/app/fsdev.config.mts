/**
 * What `fsdev run` loads for the model-stalls goal: one flow, `stalls`, whose
 * actions are generators on the real AI SDK adapter (`createAiSdkModelResolver`
 * over `@ai-sdk/openai`'s chat model), calling two local HTTP servers the goal's
 * runner starts:
 *
 * - `STALL_URL`: accepts every call and then stalls in the mode the model id
 *   names (`first`: no bytes, not even headers; `mid`: one text delta, then
 *   nothing; `late`: answers only after `LATE_MS`).
 * - `ANSWER_URL`: answers every call with the run's fixed sentence.
 *
 * A model id is `<server>/<mode>`. `stall-own-fetch/<mode>` is the stalling
 * server through a provider built with its own `fetch` (node:http, no time
 * limit), the way an app gets past Node's 300-second `fetch` limits.
 *
 * `GOAL_CONTROL=no-limit` sets `timeout: false` on every generator.
 */
import { request as httpRequest } from "node:http";
import { z } from "zod";
import { defineFlow, generator } from "@flow-state-dev/core";
import { createAiSdkModelResolver } from "@flow-state-dev/core/models";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createOpenAI } from "@ai-sdk/openai";

const STALL_URL = process.env.STALL_URL ?? "";
const ANSWER_URL = process.env.ANSWER_URL ?? "";
if (STALL_URL === "" || ANSWER_URL === "") throw new Error("STALL_URL and ANSWER_URL name the goal's local servers");
const noLimit = process.env.GOAL_CONTROL === "no-limit";

/** A `fetch` over node:http with no time limit of its own, for the override leg. */
const ownFetch: typeof fetch = (input, init) =>
  new Promise((resolve, reject) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = new Headers(init?.headers);
    const req = httpRequest(url, { method: init?.method ?? "GET", headers: Object.fromEntries(headers) }, (res) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          res.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)));
          res.on("end", () => controller.close());
          res.on("error", (error) => controller.error(error));
        },
        cancel() {
          res.destroy();
        },
      });
      const responseHeaders = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (typeof value === "string") responseHeaders.set(key, value);
      }
      resolve(new Response(body, { status: res.statusCode ?? 500, headers: responseHeaders }));
    });
    req.setTimeout(0);
    init?.signal?.addEventListener("abort", () => req.destroy(init.signal!.reason as Error));
    req.on("error", reject);
    if (typeof init?.body === "string") req.write(init.body);
    req.end();
  });

const providers = {
  stall: createOpenAI({ baseURL: `${STALL_URL}/v1`, apiKey: "goal" }),
  "stall-own-fetch": createOpenAI({ baseURL: `${STALL_URL}/v1`, apiKey: "goal", fetch: ownFetch }),
  answer: createOpenAI({ baseURL: `${ANSWER_URL}/v1`, apiKey: "goal" }),
};

const modelResolver = createAiSdkModelResolver((id: string) => {
  const [server, mode] = id.split("/") as [keyof typeof providers, string];
  const provider = providers[server];
  if (provider === undefined || mode === undefined) throw new Error(`no goal model "${id}"`);
  return provider.chat(mode);
});

/** The short limits every leg but `default` and `override` sets. */
const short = { firstChunkMs: 2_000, chunkMs: 2_000, stepMs: 3_000 };
const limits = (timeout: typeof short | { firstChunkMs: number } | undefined) =>
  noLimit ? { timeout: false as const } : timeout === undefined ? {} : { timeout };

const input = z.object({ message: z.string() });
const streamed = { itemVisibility: { client: true, history: true } };
const chat = (name: string, model: string | string[], timeout: typeof short | { firstChunkMs: number } | undefined) =>
  generator({ name, model, inputSchema: input, prompt: "Answer in one sentence.", user: (i) => i.message, ...streamed, ...limits(timeout) });

const stalls = defineFlow({
  kind: "stalls",
  actions: {
    first: chat("first", "stall/first", short),
    mid: chat("mid", "stall/mid", short),
    fallback: chat("fallback", ["stall/first", "answer/fixed"], short),
    unstreamed: generator({
      name: "unstreamed",
      model: "stall/first",
      inputSchema: input,
      outputSchema: z.object({ answer: z.string() }),
      prompt: "Answer in one sentence.",
      user: (i) => i.message,
      ...limits(short),
    }),
    default: chat("default", "stall/first", undefined),
    override: chat("override", "stall-own-fetch/late", { firstChunkMs: 330_000 }),
  },
})();

export default createFlowState({
  flows: [stalls],
  modelResolver,
  stores: { default: { primary: inMemoryStores() } },
} as never);

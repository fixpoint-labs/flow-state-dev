// Throwaway POC for FIX-861: what FSD does today when a streamed call stalls.
// Run from packages/core: npx tsx ../../specs/issues/FIX-861/poc/stall-behaviour/today.mts
// 1. A generator model over a stalling provider: the stream never ends (no limit to pass).
// 2. The fallback list's retry check on the error a stall would raise once a limit exists.
import { wrapAiSdkModel } from "../../../../../packages/core/src/models/createAiSdkModelResolver";
import { isRetryableError } from "../../../../../packages/core/src/models/fallbackModel";

const stalling = {
  specificationVersion: "v4", provider: "mock", modelId: "stall", supportedUrls: {},
  async doGenerate() { throw new Error("not used"); },
  async doStream() {
    return { stream: new ReadableStream({ start(c) { c.enqueue({ type: "stream-start", warnings: [] }); } }) };
  },
};

const model = wrapAiSdkModel(stalling, "mock/stall");
const run = (async () => { for await (const _ of model.stream!({ messages: [{ role: "user", content: "x" }] })) { /* drain */ } return "ended"; })();
const outcome = await Promise.race([run.catch((e) => `threw ${e.name}`), new Promise((r) => setTimeout(() => r("still waiting after 3s"), 3000))]);
console.log("today, a stalled stream:", outcome);

const timeout = new DOMException("First chunk timeout of 200ms exceeded", "TimeoutError");
const wrapped = Object.assign(new Error("AI SDK stream failed", { cause: timeout }), { name: "ModelStreamError" });
console.log("fallback retries the stall error:", isRetryableError(wrapped));
process.exit(0);

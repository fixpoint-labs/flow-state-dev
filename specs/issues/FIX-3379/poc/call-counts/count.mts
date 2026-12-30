// Throwaway POC for FIX-3379: how many provider calls one failing model gets today.
// Run from the repo root after `pnpm install`:
//   pnpm --dir goals exec tsx ../specs/issues/FIX-3379/poc/call-counts/count.mts
// Real `wrapAiSdkModel` and `createFallbackModel` over the SDK's mock model.
// Model A always fails with a retryable 503; model B answers. The list's policy is
// the default two attempts per model (waits shortened). Prints, per path and failure
// point, how many calls A got before B answered (or the call failed).
import { createRequire } from "node:module";
const req = createRequire(new URL("../../../../../packages/core/package.json", import.meta.url));
const { MockLanguageModelV3 } = await import(req.resolve("ai/test"));
const { APICallError } = await import(req.resolve("ai"));
const { wrapAiSdkModel, createFallbackModel } = await import("../../../../../packages/core/src/models/index.ts");

const usage = { inputTokens: { total: 1, noCache: 1 }, outputTokens: { total: 1, text: 1 } };
const finishStop = { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage };
const finishError = { type: "finish", finishReason: { unified: "error", raw: undefined }, usage };
const e503 = () => new APICallError({ message: "overloaded", url: "x", requestBodyValues: {}, statusCode: 503, isRetryable: true });
const streamOf = (parts: unknown[]) => ({ stream: new ReadableStream({ start(c) { for (const p of parts) c.enqueue(p); c.close(); } }) });
const answer = [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "B answers" }, finishStop];

function failing(where: "before" | "mid") {
  let calls = 0;
  const m = new MockLanguageModelV3({
    doGenerate: async () => { calls++; throw e503(); },
    doStream: async () => {
      calls++;
      if (where === "before") throw e503();
      return streamOf([{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "half " },
        { type: "error", error: { message: "overloaded", code: "overloaded", isRetryable: true } }, finishError]);
    },
  });
  return { m, calls: () => calls };
}
const good = () => new MockLanguageModelV3({
  doGenerate: async () => ({ content: [{ type: "text", text: "B answers" }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] }),
  doStream: async () => streamOf(answer),
});
let policy = { maxAttemptsPerModel: 2, baseDelayMs: 1, maxDelayMs: 1 };
const msgs = { messages: [{ role: "user", content: "go" }] };

async function run(label: string, path: "generate" | "streamStep", where: "before" | "mid", list: boolean) {
  const a = failing(where);
  const A = wrapAiSdkModel(a.m);
  const model = list
    ? createFallbackModel({ groupName: "g", retryPolicy: policy, models: [
        { model: A, modelId: "a/a", providerName: "a" }, { model: wrapAiSdkModel(good()), modelId: "b/b", providerName: "b" }] })
    : A;
  let outcome = "answered";
  try {
    if (path === "generate") await model.generate(msgs as any);
    else for await (const _ of model.streamStep!(msgs as any)) { /* drain */ }
  } catch (err) { outcome = `failed (${(err as Error).name})`; }
  console.log(`${label.padEnd(44)} A calls: ${a.calls()}  ${outcome}`);
}

for (const attempts of [2, 3]) {
policy = { ...policy, maxAttemptsPerModel: attempts };
console.log(`maxAttemptsPerModel ${attempts}`);
await run("list, generate, 503 every call", "generate", "before", true);
await run("list, streamStep, 503 before output", "streamStep", "before", true);
await run("list, streamStep, 503 mid-answer", "streamStep", "mid", true);
}
await run("one model, streamStep, 503 mid-answer", "streamStep", "mid", false);
await run("one model, generate, 503 every call", "generate", "before", false);

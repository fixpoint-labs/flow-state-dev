// Throwaway POC for FIX-861: what the AI SDK does when a streamed call stalls.
// Run from the repo root: node specs/issues/FIX-861/poc/stall-behaviour/stall.mjs (resolves `ai` from packages/core).
// A mock model opens a stream and then sends nothing ("first"), or sends one
// text delta and then nothing ("mid"). Prints the stream parts, how the
// settled promises end, and how many model calls the SDK made.
import { createRequire } from "node:module";
const req = createRequire(new URL("../../../../../packages/core/package.json", import.meta.url));
const { streamText } = await import(req.resolve("ai"));

let calls = 0;
function stallingModel(mode) {
  return {
    specificationVersion: "v4", provider: "mock", modelId: "stall", supportedUrls: {},
    async doGenerate() { throw new Error("not used"); },
    async doStream({ abortSignal }) {
      calls += 1;
      return { stream: new ReadableStream({ start(c) {
        c.enqueue({ type: "stream-start", warnings: [] });
        if (mode === "mid") {
          c.enqueue({ type: "text-start", id: "t" });
          c.enqueue({ type: "text-delta", id: "t", delta: "hello " });
        }
        abortSignal?.addEventListener("abort", () => { try { c.error(abortSignal.reason); } catch {} });
      } }) };
    },
  };
}

for (const maxRetries of [0, 2]) {
  for (const mode of ["first", "mid"]) {
    calls = 0;
    const r = streamText({ model: stallingModel(mode), prompt: "x", maxRetries,
      timeout: { firstChunkMs: 200, chunkMs: 200 }, onError() {} });
    const parts = [];
    for await (const p of r.fullStream) {
      parts.push(p.type === "abort" ? `abort(${p.reason?.name})` : p.type === "error" ? `error(${p.error?.name})` : p.type);
    }
    let finish;
    try { finish = await r.finishReason; } catch (e) { finish = `rejects ${e.name}: ${e.message}`; }
    console.log({ maxRetries, mode, calls, parts: parts.join(" "), finish });
  }
}

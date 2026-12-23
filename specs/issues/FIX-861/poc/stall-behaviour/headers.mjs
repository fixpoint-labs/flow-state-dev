// Throwaway POC for FIX-861: a provider that never answers the request (no headers, so no stream).
// Run from the repo root: node specs/issues/FIX-861/poc/stall-behaviour/headers.mjs
// Shows firstChunkMs alone never fires before the stream exists; stepMs does.
import { createRequire } from "node:module";
const req = createRequire(new URL("../../../../../packages/core/package.json", import.meta.url));
const { streamText } = await import(req.resolve("ai"));
const m = { specificationVersion:"v4", provider:"mock", modelId:"m", supportedUrls:{},
  async doGenerate(){ throw new Error("no") },
  doStream({ abortSignal }) { return new Promise((_, rej) => abortSignal?.addEventListener("abort", () => rej(abortSignal.reason))); } };
for (const timeout of [{ firstChunkMs: 300, chunkMs: 300 }, { firstChunkMs: 300, chunkMs: 300, stepMs: 600 }]) {
  const t0 = Date.now();
  const r = streamText({ model: m, prompt: "x", maxRetries: 0, timeout, onError(){} });
  const out = await Promise.race([ (async()=>{ for await (const _ of r.fullStream){}; try { await r.finishReason; return "ended" } catch(e){ return `rejects ${e.name}: ${e.message}` } })(),
    new Promise(res=>setTimeout(()=>res("still waiting after 3s"),3000)) ]);
  console.log(JSON.stringify(timeout), out, Date.now()-t0, "ms");
}
process.exit(0);

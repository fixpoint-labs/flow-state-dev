// Throwaway POC for FIX-861: the same question as headers.mjs, over real HTTP.
// Run from the repo root: node specs/issues/FIX-861/poc/stall-behaviour/http-headers.mjs
// A local HTTP server accepts the connection and sends nothing, not even headers.
// The real @ai-sdk/openai provider calls it through streamText.
import http from "node:http";
import { createRequire } from "node:module";
const req = createRequire(new URL("../../../../../packages/core/package.json", import.meta.url));
const { streamText } = await import(req.resolve("ai"));
const { createOpenAI } = await import(req.resolve("@ai-sdk/openai"));

const server = http.createServer(() => { /* never write headers or a body */ });
await new Promise((r) => server.listen(0, r));
const openai = createOpenAI({ baseURL: `http://127.0.0.1:${server.address().port}/v1`, apiKey: "x" });

for (const timeout of [{ firstChunkMs: 300, chunkMs: 300 }, { firstChunkMs: 300, chunkMs: 300, stepMs: 600 }]) {
  const t0 = Date.now();
  const r = streamText({ model: openai.chat("m"), prompt: "x", maxRetries: 0, timeout, onError() {} });
  const out = await Promise.race([
    (async () => { for await (const _ of r.fullStream) {} try { await r.finishReason; return "ended"; } catch (e) { return `rejects ${e.name}: ${e.message}`; } })(),
    new Promise((res) => setTimeout(() => res("still waiting after 3s"), 3000)),
  ]);
  console.log(JSON.stringify(timeout), out, `${Date.now() - t0}ms`);
}
process.exit(0);

// Throwaway POC for FIX-3375: what AI SDK 7.1 does when a provider fails mid-answer.
// Run from the repo root after `pnpm install`:
//   node specs/issues/FIX-3375/poc/mid-answer-retry/retry.mjs
// A mock model streams reasoning and part of an answer, then sends an `error` part
// (the shape a provider's "overloaded" event takes), or drops the connection.
// Prints, per setting: model calls, the parts a `stream` reader sees with the points
// where `experimental_transform` was called, what FSD's loop would show by joining
// text deltas, and the settled text the SDK keeps.
import { createRequire } from "node:module";
const req = createRequire(new URL("../../../../../packages/core/package.json", import.meta.url));
const { streamText } = await import(req.resolve("ai"));

const usage = { inputTokens: { total: 1 }, outputTokens: { total: 1 } };
const retryable = (msg) => Object.assign(new Error(msg), { isRetryable: true });
const fatal = (msg) => Object.assign(new Error(msg), { isRetryable: false });

function model(failures, how) {
  let calls = 0;
  const m = { specificationVersion: "v4", provider: "mock", modelId: "m", supportedUrls: {},
    async doGenerate() { throw new Error("unused"); },
    async doStream() {
      const n = ++calls;
      return { stream: new ReadableStream({ start(c) {
        c.enqueue({ type: "stream-start", warnings: [] });
        c.enqueue({ type: "reasoning-start", id: "r" });
        c.enqueue({ type: "reasoning-delta", id: "r", delta: `think${n} ` });
        c.enqueue({ type: "reasoning-end", id: "r" });
        c.enqueue({ type: "text-start", id: "t0" });
        if (n <= failures) {
          c.enqueue({ type: "text-delta", id: "t0", delta: `partial${n} ` });
          if (how === "drop") { c.error(new Error("ECONNRESET")); return; }
          c.enqueue({ type: "error", error: how === "fatal" ? fatal("content refused") : retryable("overloaded") });
          c.close(); return;
        }
        c.enqueue({ type: "text-delta", id: "t0", delta: "Final answer." });
        c.enqueue({ type: "text-end", id: "t0" });
        c.enqueue({ type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage });
        c.close();
      } }) };
    } };
  return { m, calls: () => calls };
}

async function run(label, { failures, how, opts }) {
  const { m, calls } = model(failures, how);
  const log = []; let joined = ""; let segments = 0;
  const r = streamText({ model: m, prompt: "x", maxRetries: 0, ...opts,
    experimental_transform: () => { segments++; log.push(`[attempt ${segments}]`); return new TransformStream(); } });
  try {
    for await (const p of r.stream) {
      if (p.type === "text-delta") joined += p.text;
      if (["text-delta", "reasoning-delta", "error", "start-step", "finish"].includes(p.type))
        log.push(p.type === "error" ? `error(${p.error.message})` : p.type.endsWith("delta") ? `${p.type}(${p.text.trim()})` : p.type);
    }
  } catch (e) { log.push(`THROWS ${e.message}`); }
  let settled; try { settled = JSON.stringify(await r.text); } catch (e) { settled = `rejects ${e.name}`; }
  console.log(`\n${label}\n  calls ${calls()} · FSD loop would show ${JSON.stringify(joined)} · settled text ${settled}\n  ${log.join(" ")}`);
}

const quiet = { onError() {} };
await run("A. today (no streamRetries), retryable error part mid-answer", { failures: 1, how: "retryable", opts: quiet });
await run("B. streamRetries: 2, retryable error part mid-answer", { failures: 1, how: "retryable", opts: { ...quiet, streamRetries: 2 } });
await run("C. streamRetries: 2, NON-retryable error part mid-answer (SDK retries it anyway)", { failures: 1, how: "fatal", opts: { ...quiet, streamRetries: 2 } });
const onlyRetryable = { streamRetries: 0, onError: ({ error }) => (error?.isRetryable === true ? { retry: true } : undefined) };
await run("D. streamRetries: 0 + onError asks a retry only when retryable · retryable error", { failures: 1, how: "retryable", opts: onlyRetryable });
await run("E. same as D · non-retryable error (no retry, turn fails with partial)", { failures: 1, how: "fatal", opts: onlyRetryable });
await run("F. same as D · fails twice (one callback retry only)", { failures: 2, how: "retryable", opts: onlyRetryable });
await run("G. streamRetries: 2 · connection dropped mid-answer (no error part)", { failures: 1, how: "drop", opts: { ...quiet, streamRetries: 2 } });

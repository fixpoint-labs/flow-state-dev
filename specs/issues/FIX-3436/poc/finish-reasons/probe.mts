// Throwaway probe: what finish reason does the AI SDK report when a provider
// stream stops mid-answer, and when it stops at the token limit?
// Run: pnpm --dir packages/core exec tsx ../../specs/issues/<ID>/poc/finish-reasons/probe.mts
import { createServer } from "node:http";
import { streamText } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { createAnthropic } from "@ai-sdk/anthropic";

type Script = "drop" | "length";
const server = createServer((req, res) => {
  const script = (req.url ?? "").includes("anthropic") ? "anthropic" : "openai";
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const model = JSON.parse(body).model as string;
    const mode = model.split(".")[1] as Script;
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (script === "openai") {
      const chunk = (delta: object, finish: string | null = null) =>
        res.write(`data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
      chunk({ role: "assistant", content: "Half an ans" });
      if (mode === "length") { chunk({}, "length"); res.write("data: [DONE]\n\n"); }
      res.end();
    } else {
      const ev = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev("message_start", { message: { id: "m1", type: "message", role: "assistant", model, content: [], stop_reason: null, usage: { input_tokens: 3, output_tokens: 0 } } });
      ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
      ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: "Half an ans" } });
      if (mode === "length") {
        ev("content_block_stop", { index: 0 });
        ev("message_delta", { delta: { stop_reason: "max_tokens" }, usage: { output_tokens: 4 } });
        ev("message_stop", {});
      }
      res.end();
    }
  });
});
await new Promise<void>((r) => server.listen(0, r));
const port = (server.address() as { port: number }).port;
const openai = createOpenAI({ apiKey: "x", baseURL: `http://127.0.0.1:${port}/openai/v1` });
const anthropic = createAnthropic({ apiKey: "x", baseURL: `http://127.0.0.1:${port}/anthropic/v1` });
for (const [name, lm] of [
  ["openai chat drop", openai.chat("m.drop")],
  ["openai chat length", openai.chat("m.length")],
  ["anthropic drop", anthropic("m.drop")],
  ["anthropic length", anthropic("m.length")],
] as const) {
  const r = streamText({ model: lm, prompt: "hi", maxRetries: 0 });
  let text = ""; const parts: string[] = [];
  for await (const p of r.fullStream) { parts.push(p.type); if (p.type === "text-delta") text += p.text; }
  console.log(name.padEnd(20), "finishReason=", await r.finishReason, "text=", JSON.stringify(text), "error part:", parts.includes("error"));
}
// (closed at end)

// Part 2: FSD's adapter today, one streamed step over the same drop.
const { wrapAiSdkModel } = await import("/home/user/flow-state-dev/packages/core/src/models/index.ts");

await new Promise((r) => setTimeout(r, 50));
for (const [name, lm] of [["fsd streamStep openai drop", openai.chat("m.drop")], ["fsd streamStep anthropic drop", anthropic("m.drop")], ["fsd streamStep openai length", openai.chat("m.length")]] as const) {
  const m = wrapAiSdkModel(lm);
  let text = ""; let finish: unknown; let threw: unknown;
  try {
    for await (const c of m.streamStep!({ messages: [{ role: "user", content: "hi" }] } as any)) {
      if (c.type === "text_delta") text += c.textDelta; if (c.type === "finish") finish = c.finishReason;
    }
  } catch (e) { threw = (e as Error).message; }
  console.log(name.padEnd(30), "finish chunk=", finish, "text=", JSON.stringify(text), "threw=", threw);
}
// (closed at end)
server.close();

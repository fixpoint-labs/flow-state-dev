/**
 * The scripted model: a local OpenAI-compatible endpoint the installed Teammates is pointed at with
 * `OPENAI_BASE_URL`. Every turn answers one fixed line naming the model it was asked for, and every
 * request is recorded with the model and the key it carried, so a leg grades which model and which
 * key a real turn used, not the reply's wording.
 *
 * Serves the Responses API (`POST …/responses`, what `@ai-sdk/openai` calls by default) and Chat
 * Completions (`POST …/chat/completions`), streamed or not, as the request asks.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** One request the stub answered: the model asked for and the bearer key sent. */
export interface StubCall {
  path: string;
  model: string;
  key: string;
}

/** The line every turn answers, for `model`. */
export const stubAnswer = (model: string) => `Stub answer from ${model}.`;

const usage = { input_tokens: 5, output_tokens: 6, total_tokens: 11 };

/** Start the stub on a free loopback port. `base` is the `OPENAI_BASE_URL` to hand the app. */
export async function startStubModel(): Promise<{ base: string; calls: StubCall[]; close: () => Promise<void> }> {
  const calls: StubCall[] = [];
  const server = createServer((req, res) => handle(req, res, calls));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}/v1`,
    calls,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

function handle(req: IncomingMessage, res: ServerResponse, calls: StubCall[]): void {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    let parsed: { model?: string; stream?: boolean } = {};
    try {
      parsed = JSON.parse(body || "{}");
    } catch {}
    const model = parsed.model ?? "(none)";
    const stream = parsed.stream === true;
    const path = (req.url ?? "").replace(/\?.*$/, "");
    const key = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
    const text = stubAnswer(model);
    if (req.method === "POST" && path.endsWith("/responses")) {
      calls.push({ path, model, key });
      return stream ? responsesStream(res, model, text) : json(res, responsesBody(model, text));
    }
    if (req.method === "POST" && path.endsWith("/chat/completions")) {
      calls.push({ path, model, key });
      return stream ? chatStream(res, model, text) : json(res, chatBody(model, text));
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { message: `the stub model serves no ${req.method} ${path}` } }));
  });
}

function json(res: ServerResponse, value: unknown): void {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(value));
}

function sse(res: ServerResponse, events: unknown[]): void {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
  res.end("data: [DONE]\n\n");
}

const now = () => Math.floor(Date.now() / 1000);

function responsesBody(model: string, text: string) {
  return {
    id: "resp_stub",
    object: "response",
    created_at: now(),
    model,
    status: "completed",
    output: [{ type: "message", id: "msg_stub", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] }],
    usage,
  };
}

function responsesStream(res: ServerResponse, model: string, text: string): void {
  const response = { id: "resp_stub", created_at: now(), model };
  const item = { type: "message", id: "msg_stub", role: "assistant", status: "in_progress", content: [] };
  sse(res, [
    { type: "response.created", response },
    { type: "response.output_item.added", output_index: 0, item },
    { type: "response.output_text.delta", item_id: "msg_stub", output_index: 0, content_index: 0, delta: text },
    { type: "response.output_item.done", output_index: 0, item: { ...item, status: "completed", content: [{ type: "output_text", text, annotations: [] }] } },
    { type: "response.completed", response: { ...response, status: "completed", usage } },
  ]);
}

function chatBody(model: string, text: string) {
  return {
    id: "chatcmpl_stub",
    object: "chat.completion",
    created: now(),
    model,
    choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }],
    usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 },
  };
}

function chatStream(res: ServerResponse, model: string, text: string): void {
  const base = { id: "chatcmpl_stub", object: "chat.completion.chunk", created: now(), model };
  sse(res, [
    { ...base, choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] },
    { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 5, completion_tokens: 6, total_tokens: 11 } },
  ]);
}

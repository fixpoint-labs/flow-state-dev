/**
 * The model-stalls goal's two local model servers, speaking OpenAI's chat
 * completions API on a free loopback port each.
 *
 * - The stalling server reads the mode from the request's `model` field:
 *   `first` holds the socket open and writes nothing, not even headers; `mid`
 *   sends headers and one text delta, then nothing; `late` answers only after
 *   `lateMs`. It never closes a stalled socket and never sends an error, so
 *   only a limit on the caller's side can end the call.
 * - The answering server answers every call, streamed or not, with `sentence`.
 *
 * Every call is counted by mode, so a leg can say which server a turn reached.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

export interface ModelServer {
  url: string;
  /** Calls received, by the request's `model` field. */
  calls: Map<string, number>;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>)));
  });
}

const chunk = (model: string, delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

/** Answer one call with `text`, streamed when it asked to be. */
function answer(res: ServerResponse, body: Record<string, unknown>, text: string): void {
  const model = String(body.model);
  if (body.stream === true) {
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(chunk(model, { role: "assistant", content: text }));
    res.write(chunk(model, {}, "stop"));
    res.write(`data: ${JSON.stringify({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`);
    res.end("data: [DONE]\n\n");
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "goal",
      object: "chat.completion",
      created: 0,
      model,
      choices: [{ index: 0, message: { role: "assistant", content: JSON.stringify({ answer: text }) }, finish_reason: "stop" }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    })
  );
}

async function listen(handle: (req: IncomingMessage, res: ServerResponse, body: Record<string, unknown>) => void): Promise<ModelServer> {
  const calls = new Map<string, number>();
  const server: Server = createServer(async (req, res) => {
    const body = await readBody(req);
    const model = String(body.model);
    calls.set(model, (calls.get(model) ?? 0) + 1);
    handle(req, res, body);
  });
  // Node's own server limits would end a stalled response from this side.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    calls,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** The server that accepts every call and then stalls in the call's mode. */
export function stallingServer(lateMs: number): Promise<ModelServer> {
  return listen((_req, res, body) => {
    const mode = String(body.model);
    if (mode === "first") return; // hold the socket; write nothing
    if (mode === "mid") {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(chunk(mode, { role: "assistant", content: "Partly there" }));
      return; // then nothing
    }
    if (mode === "late") {
      setTimeout(() => answer(res, body, "The late answer arrived."), lateMs);
      return;
    }
    res.writeHead(400).end();
  });
}

/** The server that answers every call with `sentence`. */
export function answeringServer(sentence: string): Promise<ModelServer> {
  return listen((_req, res, body) => answer(res, body, sentence));
}

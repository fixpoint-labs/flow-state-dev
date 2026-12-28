/**
 * The tool-limits goal's two local servers, each on a free loopback port.
 *
 * - **The scripted model** speaks OpenAI's streaming chat completions. A model
 *   id is `<leg>/<tool>`: a call whose messages hold no tool result calls
 *   `<tool>` with `{}` (`-` means none: it answers at once); once a tool result
 *   is in the messages it waits `waitMs`, then answers with the run's sentence,
 *   so the process outlives any limit it is graded on. Every call is kept,
 *   by leg, with when it came: the second call's clock is when the tool's result landed.
 * - **The MCP server** speaks just enough Streamable HTTP MCP (`initialize`,
 *   `tools/list`, `tools/call`) for `@ai-sdk/mcp`'s client. Its path names the
 *   leg and the mode, `/<mode>/<leg>`: `hold` answers the handshake and the
 *   list, then holds every `tools/call` open; `stuck-list` holds `tools/list`
 *   open. It never closes a held socket, never answers one and never sends an
 *   error, so only the caller can end the call. It logs each held request and
 *   when the client dropped it, and each `notifications/cancelled`; `GET /log`
 *   answers the held requests, for a leg's driver in another process.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** One request the MCP server held: when it came, and when the client dropped it. */
export interface HeldRequest {
  leg: string;
  method: string;
  id: string | number;
  receivedAt: number;
  /** When the client closed the request; absent while it is still open. */
  droppedAt?: number;
}

export interface McpServer {
  url: string;
  held: HeldRequest[];
  /** Each `notifications/cancelled` the client sent, by leg. */
  cancelled: Array<{ leg: string; requestId: unknown; at: number }>;
  close(): Promise<void>;
}

export interface ModelServer {
  url: string;
  /** Each call, by leg: when it came, and its request body. */
  calls: Map<string, Array<{ receivedAt: number; body: Record<string, unknown> }>>;
  close(): Promise<void>;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw));
  });
}

async function listen(handle: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; url: string }> {
  const server = createServer(handle);
  // Node's own server limits would end a held request from this side.
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const closer = (server: Server) => () =>
  new Promise<void>((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  });

const chunk = (model: string, delta: Record<string, unknown>, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;

const usage = (model: string) =>
  `data: ${JSON.stringify({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })}\n\n`;

/** The scripted model: call the leg's tool once, then answer `sentence` `waitMs` after its result. */
export async function modelServer(sentence: string, waitMs: number): Promise<ModelServer> {
  const calls: ModelServer["calls"] = new Map();
  const { server, url } = await listen(async (req, res) => {
    const receivedAt = Date.now();
    const body = JSON.parse((await readBody(req)) || "{}") as Record<string, unknown>;
    const model = String(body.model);
    const [leg = "", tool = "-"] = model.split("/");
    calls.set(leg, [...(calls.get(leg) ?? []), { receivedAt, body }]);
    const messages = (body.messages ?? []) as Array<{ role?: string }>;
    const answered = messages.some((m) => m.role === "tool");
    res.writeHead(200, { "content-type": "text/event-stream" });
    if (tool !== "-" && !answered) {
      res.write(chunk(model, { role: "assistant", tool_calls: [{ index: 0, id: `call_${leg}`, type: "function", function: { name: tool, arguments: "{}" } }] }));
      res.write(chunk(model, {}, "tool_calls"));
      res.write(usage(model));
      res.end("data: [DONE]\n\n");
      return;
    }
    if (answered) await new Promise((resolve) => setTimeout(resolve, waitMs));
    res.write(chunk(model, { role: "assistant", content: sentence }));
    res.write(chunk(model, {}, "stop"));
    res.write(usage(model));
    res.end("data: [DONE]\n\n");
  });
  return { url, calls, close: closer(server) };
}

/** The one tool the MCP server lists. */
const WAIT_TOOL = { name: "wait", description: "Waits for the report.", inputSchema: { type: "object", properties: {} } };

/** The MCP server that holds what its mode says to hold, and logs when the client lets go. */
export async function mcpServer(): Promise<McpServer> {
  const held: HeldRequest[] = [];
  const cancelled: McpServer["cancelled"] = [];
  const { server, url } = await listen(async (req, res) => {
    if (req.method === "GET" && req.url === "/log") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(held));
      return;
    }
    const [, mode = "", leg = ""] = (req.url ?? "").split("/");
    if (req.method !== "POST") {
      // The transport's optional inbound SSE stream is declined.
      res.writeHead(405).end();
      return;
    }
    const message = JSON.parse((await readBody(req)) || "{}") as { id?: string | number; method?: string; params?: Record<string, unknown> };
    if (message.id === undefined) {
      if (message.method === "notifications/cancelled") cancelled.push({ leg, requestId: message.params?.requestId, at: Date.now() });
      res.writeHead(202).end();
      return;
    }
    const reply = (payload: Record<string, unknown>) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...payload }));
    const hold = () => {
      const entry: HeldRequest = { leg, method: String(message.method), id: message.id!, receivedAt: Date.now() };
      held.push(entry);
      res.on("close", () => {
        if (!res.writableEnded) entry.droppedAt = Date.now();
      });
    };
    switch (message.method) {
      case "initialize":
        return reply({ result: { protocolVersion: message.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "goal-mcp", version: "1.0.0" } } });
      case "tools/list":
        return mode === "stuck-list" ? hold() : reply({ result: { tools: [WAIT_TOOL] } });
      case "tools/call":
        return hold();
      default:
        return reply({ error: { code: -32601, message: `Method not found: ${message.method}` } });
    }
  });
  return { url, held, cancelled, close: closer(server) };
}

/**
 * The tool-limits goal's MCP server, on a free loopback port. It speaks just
 * enough Streamable HTTP MCP (`initialize`, `tools/list`, `tools/call`) for
 * `@ai-sdk/mcp`'s client. Its path names the leg and the mode, `/<mode>/<leg>`:
 * `hold` answers the handshake and the list, then holds every `tools/call`
 * open; `stuck-list` holds `tools/list` open. It never closes a held socket,
 * never answers one and never sends an error, so only the caller can end the
 * call. It logs each held request and when the client dropped it, and each
 * `notifications/cancelled`; `GET /log` answers the held requests, for a leg's
 * driver in another process.
 */
import type { IncomingMessage } from "node:http";
import { holdingServer } from "../../lib/scripted-model.mts";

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

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => resolve(raw));
  });
}

/** The one tool the MCP server lists. */
const WAIT_TOOL = { name: "wait", description: "Waits for the report.", inputSchema: { type: "object", properties: {} } };

/** The MCP server that holds what its mode says to hold, and logs when the client lets go. */
export async function mcpServer(): Promise<McpServer> {
  const held: HeldRequest[] = [];
  const cancelled: McpServer["cancelled"] = [];
  const server = await holdingServer(async (req, res) => {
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
  return { ...server, held, cancelled };
}

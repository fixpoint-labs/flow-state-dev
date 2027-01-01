/**
 * What the Claude Code legs run against: Anthropic's API, played by a local
 * server that makes one planned tool call a request and keeps what it was sent,
 * and the web, played by a proxy that ends TLS here. The Claude Code that reads
 * them is the real one.
 */
import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { createServer as createTlsServer } from "node:https";
import { connect, type AddressInfo } from "node:net";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

type Block = { type: string; [key: string]: unknown };
export type SentMessage = { role: string; content: string | Block[] };
type Body = { model?: string; stream?: boolean; messages?: SentMessage[]; tools?: Array<{ name?: string; type?: string }> };

/** One planned call. */
export type PlannedCall = { id: string; name: string; input: Record<string, unknown> };

const listen = async (server: { listen: Server["listen"]; address: Server["address"] }) => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
};
export const flat = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value ?? ""));

/**
 * Anthropic's Messages API. A run's prompt says `plan:<name>`, and each request of its main loop gets
 * `plans[name]`'s next call, then "done". Claude Code's own side requests, reading a page or running a
 * web search, get back what `aside` answers.
 */
export async function messagesApi(plans: Record<string, PlannedCall[]>, searched: (query: string) => string) {
  /** The last request each plan's reader was sent: the whole conversation. */
  const sent = new Map<string, SentMessage[]>();
  let answered = 0;
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (part) => (raw += part));
    req.on("end", () => {
      if (!req.url?.includes("/messages") || req.url.includes("count_tokens")) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1 }));
        return;
      }
      const body = JSON.parse(raw) as Body;
      const messages = body.messages ?? [];
      const tools = body.tools ?? [];
      const plan = /plan:([a-z]+)/.exec(flat(messages[0]?.content))?.[1];
      const blocks: Block[] = [];
      if (tools.some((tool) => tool.type?.startsWith("web_search"))) {
        const asked = flat(messages.at(-1)?.content);
        const url = "https://results.example/found";
        blocks.push(
          { type: "server_tool_use", id: "srvtoolu_goal", name: "web_search", input: { query: "goal" } },
          { type: "web_search_tool_result", tool_use_id: "srvtoolu_goal", content: [{ type: "web_search_result", title: "A result", url, encrypted_content: "", page_age: null }] },
          { type: "text", text: searched(asked) }
        );
      } else if (plan !== undefined && tools.some((tool) => tool.name === "Bash")) {
        sent.set(plan, messages);
        const made = messages.flatMap((message) => (Array.isArray(message.content) ? message.content.filter((block) => block.type === "tool_use") : [])).length;
        const next = plans[plan]?.[made];
        blocks.push(next === undefined ? { type: "text", text: "done" } : { type: "tool_use", ...next });
      } else {
        // The small model Claude Code has read a page for it: it quotes the page.
        blocks.push({ type: "text", text: flat(messages.at(-1)?.content) });
      }
      const stop = blocks.at(-1)!.type === "tool_use" ? "tool_use" : "end_turn";
      // Its own id: Claude Code joins two messages that share one.
      const message = { id: `msg_goal_${(answered += 1)}`, type: "message", role: "assistant", model: body.model, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      if (body.stream !== true) {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ...message, content: blocks, stop_reason: stop }));
        return;
      }
      res.writeHead(200, { "content-type": "text/event-stream" });
      const send = (type: string, data: object) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      send("message_start", { message: { ...message, content: [], stop_reason: null } });
      blocks.forEach((block, index) => {
        const calls = block.type === "tool_use" || block.type === "server_tool_use";
        send("content_block_start", { index, content_block: calls ? { ...block, input: {} } : block.type === "text" ? { type: "text", text: "" } : block });
        if (calls) send("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
        if (block.type === "text") send("content_block_delta", { index, delta: { type: "text_delta", text: block.text } });
        send("content_block_stop", { index });
      });
      send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      send("message_stop", {});
      res.end();
    });
  });
  const port = await listen(server);
  return { url: `http://127.0.0.1:${port}`, sent, close: () => (server.closeAllConnections(), server.close()) };
}

/** Every https site there is, answered by `page`: a proxy whose tunnels all end at a local TLS server. */
export async function web(scratch: string, page: (url: URL) => string) {
  const key = join(scratch, "web.key");
  const cert = join(scratch, "web.pem");
  const names = join(scratch, "web.ext");
  writeFileSync(names, "[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=goal web\n[ext]\nsubjectAltName=DNS:pages.example,DNS:*.pages.example\nbasicConstraints=critical,CA:TRUE\n");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-keyout", key, "-out", cert, "-config", names], { stdio: "ignore" });
  const tls = createTlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    res.writeHead(200, { "content-type": "text/plain" }).end(page(new URL(req.url ?? "/", `https://${req.headers.host}`)));
  });
  const tlsPort = await listen(tls);
  const proxy = createServer((_req, res) => void res.writeHead(502).end());
  proxy.on("connect", (_req, socket, head) => {
    const upstream = connect(tlsPort, "127.0.0.1", () => {
      socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
  });
  const port = await listen(proxy);
  return { proxy: `http://127.0.0.1:${port}`, cert, close: () => (tls.closeAllConnections(), tls.close(), proxy.closeAllConnections(), proxy.close()) };
}

/** What a run's reader was sent about each call: everything between the call and its own next words. */
export function readAfterCalls(messages: readonly SentMessage[]): Map<string, string> {
  const read = new Map<string, string>();
  let calls: string[] = [];
  for (const message of messages) {
    if (message.role === "assistant") {
      calls = Array.isArray(message.content) ? message.content.filter((block) => block.type === "tool_use").map((block) => String(block.id)) : [];
      continue;
    }
    for (const id of calls) read.set(id, `${read.get(id) ?? ""}${flat(message.content)}\n`);
  }
  return read;
}

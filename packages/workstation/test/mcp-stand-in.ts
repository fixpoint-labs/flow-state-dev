/** A stand-in for an outside service's MCP server: a list of notes, behind three tools. */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

type Json = Record<string, any>;
const text = { type: "object", properties: { text: { type: "string" } }, required: ["text"] };
const TOOLS = [
  { name: "list_notes", description: "Lists the notes.", annotations: { readOnlyHint: true }, inputSchema: { type: "object", properties: {} } },
  { name: "add_note", title: "Add a note", description: "Adds a note.", inputSchema: text },
  { name: "delete_note", description: "Deletes a note.", annotations: { readOnlyHint: false, destructiveHint: true }, inputSchema: text },
];

export type StandIn = Awaited<ReturnType<typeof mcpStandIn>>;
export async function mcpStandIn(key: string) {
  const notes = ["Milk"];
  const calls: string[] = [];
  /** `refuse`: takes no key. `silent`: does what it is asked, and the answer is lost on the way. `slow`: the same, and it never ends. `during`: what happens elsewhere while it works. */
  const set: { refuse?: boolean; silent?: boolean; slow?: boolean; during?: () => Promise<unknown> } = {};
  const server = createServer(async (req, res) => {
    const send = (status: number, body?: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    if (set.refuse === true || req.headers.authorization !== `Bearer ${key}`) return send(401, { error: `Unauthorized: ${req.headers.authorization}` });
    if (req.method !== "POST") return send(req.method === "DELETE" ? 200 : 405);
    let body = "";
    for await (const part of req) body += String(part);
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params: Json };
    const ok = (result: unknown) => send(200, { jsonrpc: "2.0", id, result });
    if (method === "initialize") return ok({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1" } });
    if (id === undefined) return send(202);
    if (method === "tools/list") return ok({ tools: TOOLS });
    if (method !== "tools/call") return ok({});
    calls.push(params.name);
    if (params.name === "add_note") notes.push(params.arguments.text);
    if (params.name === "delete_note") notes.splice(notes.indexOf(params.arguments.text), 1);
    await set.during?.();
    if (set.slow === true) return;
    if (set.silent === true) return void req.socket.destroy();
    return ok({ content: [{ type: "text", text: `Notes: ${notes.join(", ")}` }], isError: false });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, notes, calls, set, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
}

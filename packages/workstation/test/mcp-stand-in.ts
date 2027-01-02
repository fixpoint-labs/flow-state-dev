/** A stand-in for an outside service's MCP server: a list of notes, behind three tools, for a key or (`mcpSignInStandIn`) a sign-in. */
import { createHash, randomUUID } from "node:crypto";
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
export const mcpStandIn = (key: string) => standIn((auth) => auth === `Bearer ${key}`);
/** Another service's own tools, in place of the notes. `answer` throws what it refuses. */
export interface Served {
  readonly tools: readonly Json[];
  readonly answer: (tool: string, args: Json) => Json;
  /** The address it goes by, where a test sends that address's calls here. */
  readonly origin: string;
}
async function standIn(takes: (authorization: string | undefined) => boolean, other?: (url: URL, body: string) => Promise<{ status?: number; body: unknown } | undefined>, served?: Served) {
  const notes = ["Milk"];
  const calls: string[] = [];
  /** `refuse`: takes no key. `silent`: does what it is asked, and the answer is lost on the way. `slow`: the same, and it never ends. `during`: what happens elsewhere while it works, `refusing`: while it says no. */
  const set: { refusing?: () => Promise<unknown>; refuse?: boolean; silent?: boolean; slow?: boolean; during?: () => Promise<unknown> } = {};
  const server = createServer(async (req, res) => {
    const send = (status: number, body?: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(body === undefined ? undefined : JSON.stringify(body));
    let body = "";
    for await (const part of req) body += String(part);
    const answer = await other?.(new URL(req.url!, served?.origin ?? `http://${req.headers.host}`), body);
    if (answer !== undefined) return send(answer.status ?? 200, answer.body);
    if (set.refuse === true || !takes(req.headers.authorization)) {
      await set.refusing?.();
      return send(401, { error: `Unauthorized: ${req.headers.authorization}` });
    }
    if (req.method !== "POST") return send(req.method === "DELETE" ? 200 : 405);
    const { id, method, params } = JSON.parse(body) as { id?: number; method: string; params: Json };
    const ok = (result: unknown) => send(200, { jsonrpc: "2.0", id, result });
    if (method === "initialize") return ok({ protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stand-in", version: "1" } });
    if (id === undefined) return send(202);
    if (method === "tools/list") return ok({ tools: served?.tools ?? TOOLS });
    if (method !== "tools/call") return ok({});
    calls.push(params.name);
    let said = { text: "", isError: false };
    try {
      if (served !== undefined) said.text = JSON.stringify(served.answer(params.name, params.arguments));
    } catch (error) {
      said = { text: JSON.stringify({ code: "validation_error", message: (error as Error).message }), isError: true };
    }
    if (params.name === "add_note") notes.push(params.arguments.text);
    if (params.name === "delete_note") notes.splice(notes.indexOf(params.arguments.text), 1);
    await set.during?.();
    if (set.slow === true) return;
    if (set.silent === true) return void req.socket.destroy();
    return ok({ content: [{ type: "text", text: served === undefined ? `Notes: ${notes.join(", ")}` : said.text }], isError: said.isError });
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, notes, calls, set, close: () => new Promise<void>((done) => (server.closeAllConnections(), server.close(() => done()))) };
}

/** The same notes for a service that takes an OAuth sign-in, as MCP describes it. Each refresh token works once. */
export async function mcpSignInStandIn(served?: Served) {
  const codes = new Map<string, { challenge: string; redirect: string; client: string }>();
  const clients = new Map<string, string[]>();
  const live = { access: new Set<string>(), refresh: new Set<string>() };
  /** Every token given out: none may show anywhere. */
  const given: string[] = [];
  /** `down`: the token endpoint fails for now. `renewing`: what happens elsewhere while it renews. `at`: the other origin it says to sign in at. */
  const auth: { renewals: number; down: boolean; renewing?: () => Promise<unknown>; at?: string } = { renewals: 0, down: false };
  const grant = () => {
    const [access_token, refresh_token] = [`access_${randomUUID()}`, `refresh_${randomUUID()}`];
    live.access.add(access_token);
    live.refresh.add(refresh_token);
    given.push(access_token, refresh_token);
    return { body: { access_token, refresh_token, token_type: "bearer", expires_in: 3600 } };
  };
  const service = await standIn(
    (authorization) => live.access.has(authorization?.replace("Bearer ", "") ?? ""),
    async ({ origin: own, pathname }, body) => {
      const origin = auth.at ?? own;
      if (pathname.startsWith("/.well-known/oauth-protected-resource")) return { body: { resource: `${own}/mcp`, authorization_servers: [origin] } };
      if (pathname.startsWith("/.well-known/")) return { body: { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`, response_types_supported: ["code"], code_challenge_methods_supported: ["S256"], token_endpoint_auth_methods_supported: ["none"] } };
      if (pathname === "/register") {
        const asked = JSON.parse(body) as { redirect_uris: string[] };
        const client_id = `client_${clients.size + 1}`;
        clients.set(client_id, asked.redirect_uris);
        return { status: 201, body: { ...asked, client_id } };
      }
      if (pathname !== "/token") return undefined;
      if (auth.down) return { status: 503, body: { error: "server_error" } };
      const sent = new URLSearchParams(body);
      const refused = { status: 400, body: { error: "invalid_grant" } };
      if (sent.get("grant_type") === "refresh_token") {
        if (!live.refresh.delete(sent.get("refresh_token")!)) return refused;
        auth.renewals += 1;
        await auth.renewing?.();
        return grant();
      }
      const code = codes.get(sent.get("code")!);
      codes.delete(sent.get("code")!);
      const fits = code !== undefined && code.client === sent.get("client_id") && code.redirect === sent.get("redirect_uri") && code.challenge === createHash("sha256").update(sent.get("code_verifier")!).digest("base64url");
      return fits ? grant() : refused;
    },
    served,
  );
  return {
    ...service,
    auth,
    live,
    given,
    clients,
    /** What a person's yes on the service's page does: the address the browser is sent back to. */
    approve: (page: string): URL => {
      const asked = new URL(page).searchParams;
      const back = new URL(asked.get("redirect_uri")!);
      if (!clients.get(asked.get("client_id")!)?.includes(back.href)) throw new Error("This address isn't the one the app registered.");
      const code = `code_${randomUUID()}`;
      codes.set(code, { challenge: asked.get("code_challenge")!, redirect: back.href, client: asked.get("client_id")! });
      back.searchParams.set("code", code);
      back.searchParams.set("state", asked.get("state")!);
      return back;
    },
  };
}

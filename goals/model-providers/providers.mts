/**
 * Stand-ins for Anthropic, OpenAI, OpenRouter and Vercel's gateway on one
 * loopback port, each speaking its own format. `standIns` sends the app's
 * requests to them by rewriting the host of every outgoing call, so the app
 * under test keeps the real provider packages, their real addresses, and real
 * HTTP answers.
 */
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

const HOSTS = {
  "api.anthropic.com": "anthropic",
  "api.openai.com": "openai",
  "openrouter.ai": "openrouter",
  "ai-gateway.vercel.sh": "vercel",
} as const;
export type Account = (typeof HOSTS)[keyof typeof HOSTS];

/** The tokens an answer says it used. */
export interface Tokens {
  input: number;
  output: number;
}
const ONE_EACH: Tokens = { input: 1, output: 1 };

/** What an account answers a call with, and the tokens it reports for it (one each when not said): `silent` takes the request and never answers it. */
export type Reply = { silent: true } | { text: string; used?: Tokens } | { tool: string; args: unknown; used?: Tokens } | { status: number; error: Record<string, unknown> };
/** One call a stand-in got: who was asked, and for which model, in the spelling it was sent. */
export interface Call {
  account: Account;
  model: string;
  /** The key the call was made with. */
  key: string;
  /** The tokens the answer reported, or `null` when it reported none. */
  used: Tokens | null;
}
/** `n` is the 1-based number of this account's call since the last `script`. */
export type Script = (account: Account, n: number) => Reply;

const chatUsage = (used: Tokens) => ({ prompt_tokens: used.input, completion_tokens: used.output, total_tokens: used.input + used.output });

/** The same answers to a call that asked for one JSON body, not a stream (a helper's). Only text is needed. */
const WHOLE: Record<Exclude<Account, "vercel">, (text: string, model: string, used: Tokens) => object> = {
  anthropic: (text, model, used) => ({ id: "msg_1", type: "message", role: "assistant", model, content: [{ type: "text", text }], stop_reason: "end_turn", stop_sequence: null, usage: { input_tokens: used.input, output_tokens: used.output } }),
  openrouter: (text, model, used) => ({ id: "gen_1", object: "chat.completion", created: 0, model, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage: chatUsage(used) }),
  openai: (text, model, used) => ({ id: "resp_1", created_at: 0, model, output: [{ type: "message", id: "msg_1", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }], usage: { input_tokens: used.input, output_tokens: used.output } }),
};

const FORMATS: Record<Exclude<Account, "vercel">, (reply: Exclude<Reply, { status: number } | { silent: true }>, model: string, used: Tokens) => object[]> = {
  anthropic(reply, model, used) {
    const block = "text" in reply ? { type: "text", text: "" } : { type: "tool_use", id: "call_1", name: reply.tool, input: {} };
    const delta = "text" in reply ? { type: "text_delta", text: reply.text } : { type: "input_json_delta", partial_json: JSON.stringify(reply.args) };
    return [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: used.input, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: block },
      { type: "content_block_delta", index: 0, delta },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: "text" in reply ? "end_turn" : "tool_use", stop_sequence: null }, usage: { output_tokens: used.output } },
      { type: "message_stop" },
    ];
  },
  openrouter(reply, model, used) {
    const chunk = (delta: object, finish_reason: string | null = null) => ({ id: "gen_1", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason }] });
    const usage = { id: "gen_1", object: "chat.completion.chunk", created: 0, model, choices: [], usage: chatUsage(used) };
    return "text" in reply
      ? [chunk({ role: "assistant", content: reply.text }), chunk({}, "stop"), usage]
      : [chunk({ tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: reply.tool, arguments: JSON.stringify(reply.args) } }] }), chunk({}, "tool_calls"), usage];
  },
  openai(reply, model, used) {
    if (!("text" in reply)) throw new Error("the OpenAI stand-in only answers in text");
    const item = { type: "message", id: "msg_1", role: "assistant" };
    return [
      { type: "response.created", sequence_number: 0, response: { id: "resp_1", created_at: 0, model } },
      { type: "response.output_item.added", sequence_number: 1, output_index: 0, item: { ...item, status: "in_progress", content: [] } },
      { type: "response.output_text.delta", sequence_number: 2, item_id: "msg_1", output_index: 0, content_index: 0, delta: reply.text },
      { type: "response.output_item.done", sequence_number: 3, output_index: 0, item: { ...item, status: "completed", content: [{ type: "output_text", text: reply.text, annotations: [] }] } },
      { type: "response.completed", sequence_number: 4, response: { id: "resp_1", created_at: 0, model, usage: { input_tokens: used.input, output_tokens: used.output } } },
    ];
  },
};

function send(res: ServerResponse, account: Account, reply: Reply, model: string, stream: boolean): void {
  if ("silent" in reply) return;
  if ("status" in reply) {
    res.writeHead(reply.status, { "content-type": "application/json" });
    res.end(JSON.stringify(account === "anthropic" ? { type: "error", error: reply.error } : { error: reply.error }));
    return;
  }
  if (account === "vercel") throw new Error("the Vercel stand-in only refuses");
  if (!stream) {
    if (!("text" in reply)) throw new Error("only a streamed call gets a tool call");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(WHOLE[account](reply.text, model, reply.used ?? ONE_EACH)));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const event of FORMATS[account](reply, model, reply.used ?? ONE_EACH) as Array<{ type?: string }>) {
    if (account === "anthropic") res.write(`event: ${event.type}\n`);
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  }
  res.end();
}

/**
 * Start the stand-ins and point this process's provider traffic at them.
 * `real` names accounts whose calls go to the real provider instead.
 */
export async function standIns() {
  let script: Script = () => ({ status: 500, error: { message: "no script" } });
  let real: readonly Account[] = [];
  let calls: Call[] = [];
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const account = HOSTS[req.url!.split("/")[1] as keyof typeof HOSTS];
      // Vercel's gateway names the model in a header, the others in the body.
      const body = JSON.parse(raw || "{}") as { model?: string; stream?: boolean };
      const model = String(req.headers["ai-language-model-id"] ?? body.model);
      const key = String(req.headers["x-api-key"] ?? req.headers.authorization ?? "").replace(/^Bearer /, "");
      const reply = script(account, calls.filter((c) => c.account === account).length + 1);
      calls.push({ account, model, key, used: "text" in reply || "tool" in reply ? (reply.used ?? ONE_EACH) : null });
      send(res, account, reply, model, body.stream === true);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  const outside = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const account = HOSTS[url.host as keyof typeof HOSTS];
    if (account === undefined) return outside(input, init);
    if (real.includes(account)) {
      calls.push({ account, model: String((JSON.parse(String(init?.body)) as { model?: string }).model), key: "", used: null });
      return outside(input, init);
    }
    return outside(`http://127.0.0.1:${port}/${url.host}${url.pathname}${url.search}`, init);
  };

  return {
    /** Where the stand-ins listen, for another process: a call to `https://<host>/<path>` goes to `<url>/<host>/<path>`. */
    url: `http://127.0.0.1:${port}`,
    /** Set what each account answers from now on, and forget the calls so far. */
    script(next: Script, realAccounts: readonly Account[] = []): void {
      script = next;
      real = realAccounts;
      calls = [];
    },
    /** The calls since the last `script`, in order. */
    calls: () => calls.map((c) => `${c.account} ${c.model}`),
    /** The same calls, each with the key it was made with. */
    log: (): readonly Call[] => calls,
    close: () => {
      globalThis.fetch = outside;
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

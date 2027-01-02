/**
 * A goal's own model server, speaking OpenAI's chat completions format on a
 * free loopback port, each call answered by a script.
 *
 * The request's `model` field is `<script>` or `<script>.<reading>`: the script
 * says what each call of that model does, and the reading keeps two runs of one
 * script apart, so each counts its own calls. Every call's body is kept, so a
 * leg can read a turn's history as the server got it.
 *
 * Errors are sent the way a provider sends them: an SSE `data:` event with an
 * `error` body, after the text it streamed, never a thrown error in FSD. A
 * script that returns without ending its response leaves the call open, and no
 * limit on this side ends it.
 */
import { createServer, type RequestListener, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/** What one call does, given its 1-based number among the calls of its model id, and its request body. */
export type Script = (call: number, say: Say, body: Record<string, unknown>) => Promise<void>;

/** The calls a script can make on the open response. */
export interface Say {
  text(...parts: string[]): Promise<void>;
  toolCall(id: string, name: string, args: string, opts?: { partial?: boolean }): Promise<void>;
  citation(url: string, title: string): Promise<void>;
  error(kind: "overloaded" | "invalid"): void;
  finish(reason: "stop" | "tool_calls"): void;
  /** An HTTP error before any output; `headers` default to a 50 ms `retry-after-ms`. */
  status(code: number, headers?: Record<string, string>): void;
  /** One raw SSE event, for a script that speaks another format (the Responses API). */
  raw(body: unknown): void;
  end(): void;
  wait(ms: number): Promise<void>;
}

export interface ModelServer {
  url: string;
  /** Calls received, by model id. */
  calls: Map<string, number>;
  /** Request bodies received, by model id, in order. */
  bodies: Map<string, Array<Record<string, unknown>>>;
  /** When each call arrived (ms since epoch), by model id, in order. */
  times: Map<string, number[]>;
  close(): Promise<void>;
}

const ERRORS = {
  overloaded: { message: "server overloaded", code: "overloaded" },
  invalid: { message: "invalid request", code: "invalid_request_error" },
};

/** Gap between text pieces, so an answer streams over several frames. */
const PIECE_MS = 40;

function sayOn(res: ServerResponse, model: string, streamed: boolean): Say {
  let open = false;
  // An unstreamed call (`stream: false`) gets its text as one JSON completion at `finish`.
  let buffered = "";
  const head = () => {
    if (open) return;
    open = true;
    res.writeHead(200, { "content-type": "text/event-stream" });
  };
  const send = (body: unknown) => {
    head();
    res.write(`data: ${JSON.stringify(body)}\n\n`);
  };
  const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
    send({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [{ index: 0, delta, finish_reason: finish }] });
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  return {
    async text(...parts) {
      if (!streamed) {
        buffered += parts.join("");
        return;
      }
      for (const part of parts) {
        chunk({ role: "assistant", content: part });
        await wait(PIECE_MS);
      }
    },
    async toolCall(id, name, args, opts) {
      const cut = opts?.partial === true ? args.slice(0, Math.floor(args.length / 2)) : args;
      chunk({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: cut } }] });
      await wait(PIECE_MS);
    },
    async citation(url, title) {
      chunk({ annotations: [{ type: "url_citation", url_citation: { start_index: 0, end_index: 1, url, title } }] });
      await wait(PIECE_MS);
    },
    error(kind) {
      send({ error: ERRORS[kind] });
      res.end();
    },
    finish(reason) {
      if (!streamed) {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "goal", object: "chat.completion", created: 0, model, choices: [{ index: 0, message: { role: "assistant", content: buffered }, finish_reason: reason }], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }));
        return;
      }
      chunk({}, reason);
      send({ id: "goal", object: "chat.completion.chunk", created: 0, model, choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
      res.end("data: [DONE]\n\n");
    },
    status(code, headers = { "retry-after-ms": "50" }) {
      res.writeHead(code, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify({ error: { message: `status ${code}`, type: "rate_limit", code: "rate_limited" } }));
    },
    raw: send,
    end: () => res.end(),
    wait,
  };
}

/** Serve `handle` on a free loopback port that holds a request open for as long as its caller does. */
export async function holdingServer(handle: RequestListener): Promise<{ url: string; close(): Promise<void> }> {
  const server = createServer(handle);
  server.requestTimeout = 0;
  server.headersTimeout = 0;
  server.keepAliveTimeout = 0;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** Serve `scripts` (by the model id's part before the dot). */
export async function modelServer(scripts: Record<string, Script>): Promise<ModelServer> {
  const calls = new Map<string, number>();
  const bodies = new Map<string, Array<Record<string, unknown>>>();
  const times = new Map<string, number[]>();
  const server = await holdingServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const body = raw === "" ? {} : (JSON.parse(raw) as Record<string, unknown>);
      const model = String(body.model);
      const n = (calls.get(model) ?? 0) + 1;
      calls.set(model, n);
      bodies.set(model, [...(bodies.get(model) ?? []), body]);
      times.set(model, [...(times.get(model) ?? []), Date.now()]);
      const script = scripts[model.split(".")[0]!];
      if (script === undefined) {
        res.writeHead(400).end();
        return;
      }
      void script(n, sayOn(res, model, body.stream === true), body).catch(() => res.destroy());
    });
  });
  return { ...server, calls, bodies, times };
}

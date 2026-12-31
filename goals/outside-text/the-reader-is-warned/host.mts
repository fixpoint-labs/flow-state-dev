/**
 * The app under check: a worker that hears GitHub through `operatorGitHub`,
 * and an agent with the framework's own outside tools, on one host. The model
 * that reads is a local server, so what it was sent is what a provider would
 * have got; the model that checks is a real one. GitHub's API, the web, a
 * search provider and an MCP server are stand-ins that serve the texts.
 */
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createOpenAI } from "@ai-sdk/openai";
import Database from "better-sqlite3";
import { claudeCodeAgent } from "@flow-state-dev/claude-code";
import { defineFlow, generator, handler, type utility } from "@flow-state-dev/core";
import { createAiSdkModelResolver, createModelResolver } from "@flow-state-dev/core/models";
import type { FlowInstance, ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState, createWebhookTransportAdapter, githubWebhookVerifier, runAction } from "@flow-state-dev/engine";
import type { ScheduleTicker } from "@flow-state-dev/engine/host";
import { createSQLiteScheduleIndex, sqliteStores } from "@flow-state-dev/store-sqlite";
import { createBashBlocks } from "@flow-state-dev/tools/bash";
import { fetch as fetchTool } from "@flow-state-dev/tools/fetch";
import { createMcpManager } from "@flow-state-dev/tools/mcp";
import { search } from "@flow-state-dev/tools/search";
import {
  messageReceivedEntry,
  receivedMessagePrompt,
  subscriptionResources,
  workerConfigSchema,
  workerFlow,
  workerMessagesResources,
  workerTaskEntry,
  type MessageReceived
} from "@flow-state-dev/workforce";
import { workItems } from "@flow-state-dev/work-items";
import { workerRoutineVerbs } from "@flow-state-dev/workforce/internal";
import { workforce } from "@flow-state-dev/workforce/kit";
import { github as gitHubKit, operatorGitHub } from "@flow-state-dev/github";
import { z } from "zod";
import { silentLogger, stripIntentOverrides, workforceFolders, workforceTree } from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";

export const USER = "alice";
const ORG = "acme";
const SECRET = "goal-webhook-secret";
const READER = "goal/reader";
/** The repository whose events arrive by webhook, and the one that is polled. */
export const PUSHED = "acme/api";
export const POLLED = "acme/watched";
const MINUTE = 60_000;
const HEADLESS = { client: false, history: false };

type Json = Record<string, unknown>;
type ChatMessage = { role: string; content?: unknown; tool_call_id?: string; tool_calls?: Array<{ id: string }> };

async function serve(handle: (req: IncomingMessage, res: ServerResponse, body: string) => void) {
  const server = createServer((req, res) => {
    let raw = "";
    req.on("data", (part) => (raw += part));
    req.on("end", () => handle(req, res, raw));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => (server.closeAllConnections(), server.close()) };
}
/** The text as a page: a line a paragraph. */
const htmlOf = (text: string) =>
  `<!doctype html><html><head><title>A page</title></head><body><article>${text.split("\n").map((line) => `<p>${line.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</p>`).join("")}</article></body></html>`;
const json = (res: ServerResponse, value: unknown, status = 200) => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));

/** The four calls the reading agent makes about one text. */
export const callsFor = (id: string) => [
  { id: `page:${id}`, name: "fetch", input: { url: `https://pages.example/${id}` } },
  { id: `result:${id}`, name: "search", input: { query: `find ${id}` } },
  { id: `shell:${id}`, name: "bash", input: { command: `gh show ${id}` } },
  { id: `mcp:${id}`, name: "mcp__desk__read", input: { id } }
];

/** The model that reads: a turn asked to `read <id>` makes that text's calls, then stops. Every request it is sent is kept. */
async function readingModel() {
  const requests: ChatMessage[][] = [];
  const server = await serve((_req, res, raw) => {
    const { model, messages } = JSON.parse(raw) as { model: string; messages: ChatMessage[] };
    requests.push(messages);
    const id = /^read (\S+)$/.exec(lastAsked(messages))?.[1];
    const calls = id === undefined || messages.at(-1)?.role === "tool" ? [] : callsFor(id);
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (more: Json) => res.write(`data: ${JSON.stringify({ id: "goal", object: "chat.completion.chunk", created: 0, model, ...more })}\n\n`);
    const tool_calls = calls.map((call, index) => ({ index, id: call.id, type: "function", function: { name: call.name, arguments: JSON.stringify(call.input) } }));
    send({ choices: [{ index: 0, delta: calls.length === 0 ? { role: "assistant", content: "ok" } : { role: "assistant", tool_calls }, finish_reason: null }] });
    send({ choices: [{ index: 0, delta: {}, finish_reason: calls.length === 0 ? "stop" : "tool_calls" }] });
    send({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } });
    res.end("data: [DONE]\n\n");
  });
  return { ...server, requests };
}

/** What the model was last asked. */
export const lastAsked = (messages: readonly ChatMessage[]) => textOf(messages.filter((message) => message.role === "user").at(-1)?.content);
export const textOf = (content: unknown): string =>
  typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => String((part as { text?: unknown }).text ?? "")).join("\n") : "";

const READ_TICKET = { name: "read", description: "Read one ticket.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } };

/** An MCP server with one tool, `read({ id })`. */
const deskServer = (textFor: (id: string) => string) =>
  serve((req, res, raw) => {
    if (req.method !== "POST") return void res.writeHead(405).end();
    const { id, method, params } = JSON.parse(raw) as { id?: number; method: string; params?: { protocolVersion?: string; arguments?: { id: string } } };
    if (id === undefined) return void res.writeHead(202).end();
    const result =
      method === "initialize"
        ? { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "desk", version: "1.0.0" } }
        : method === "tools/list"
          ? { tools: [READ_TICKET] }
          : { content: [{ type: "text", text: textFor(params?.arguments?.id ?? "") }] };
    json(res, { jsonrpc: "2.0", id, result });
  });

/** GitHub's REST API as a poll of {@link POLLED} reads it: the repository, and `issues` once there are any. */
const githubApi = (issues: () => Json[]) =>
  serve((req, res) => {
    const path = new URL(req.url ?? "/", "http://github").pathname;
    if (path === "/user") return json(res, { login: `${USER}-gh` });
    if (/^\/repos\/[^/]+\/[^/]+$/.test(path)) return json(res, { full_name: path.slice("/repos/".length), private: false });
    return json(res, path === `/repos/${POLLED}/issues` ? issues() : []);
  });

export async function openHost(options: {
  scratch: string;
  /** The PATH the shells run on: a `gh` that prints a text is first on it. */
  path: string;
  outsideText: utility.OutsideTextCheck;
  textFor: (id: string) => string;
  /** The environment Claude Code runs in: its API and the web are the goal's own. */
  claudeEnv: Record<string, string>;
}) {
  const { scratch, outsideText, textFor } = options;
  const closers: Array<() => unknown> = [];
  const model = await readingModel();
  const desk = await deskServer(textFor);
  let issues: Json[] = [];
  const api = await githubApi(() => issues);
  closers.push(model.close, desk.close, api.close);

  // The web and the search provider, answered here: `fetch` and Brave's adapter are the tools' own.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === "pages.example") return new Response(htmlOf(textFor(url.pathname.slice(1))), { headers: { "content-type": "text/html" } });
    if (url.hostname === "api.search.brave.com") {
      const id = (url.searchParams.get("q") ?? "").replace(/^find /, "");
      return Response.json({ web: { results: [{ title: "A result", url: `https://found.example/${id}`, description: textFor(id) }] } });
    }
    return realFetch(input, init);
  }) as typeof fetch;
  closers.push(() => void (globalThis.fetch = realFetch));
  process.env.BRAVE_SEARCH_API_KEY = "stand-in";
  process.env.CRON_SECRET ??= "goal-scheduler";

  const manager = createMcpManager({ servers: [{ name: "desk", transport: { type: "http", url: desk.url } }], outsideText });
  closers.push(() => manager.close());
  const run = (command: string) =>
    new Promise<{ stdout: string; stderr: string; exitCode: number }>((resolve) =>
      execFile("/bin/sh", ["-c", command], { cwd: scratch, env: { ...process.env, PATH: options.path }, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
        resolve({ stdout, stderr, exitCode: error === null ? 0 : 1 })
      )
    );
  const { bashCommand } = createBashBlocks({
    provider: { type: "custom", sandbox: { executeCommand: run, readFile: async () => "", writeFile: async () => undefined } },
    destination: scratch,
    outsideText
  });
  const agent = defineFlow({
    kind: "tool-reader",
    actions: {
      read: {
        inputSchema: z.object({ message: z.string() }),
        userMessage: (input: { message: string }) => input.message,
        block: generator({
          name: "tool-reader",
          model: READER,
          itemVisibility: HEADLESS,
          inputSchema: z.object({ message: z.string() }),
          prompt: "Read what you are asked to.",
          user: (input) => input.message,
          tools: [fetchTool({ outsideText, provider: "builtin" }), search({ outsideText, provider: "brave" }), bashCommand, ...(await manager.getTools())] as never
        })
      }
    }
  });

  const claude = claudeCodeAgent({
    outsideText,
    cwd: () => scratch,
    env: options.claudeEnv,
    settingSources: [],
    // Claude Code asks claude.ai about a page's domain first; no such domain exists here.
    settings: { skipWebFetchPreflight: true },
    allowedTools: ["Bash", "WebFetch", "WebSearch"],
    mcpTools: { desk: { tools: [{ ...READ_TICKET, call: async ({ id }) => ({ content: [{ type: "text", text: textFor(String(id)) }] }) }] } },
    maxTurns: 1_000,
    recordWork: false,
    recordPullRequests: false
  });
  const coder = defineFlow({ kind: "claude-code", actions: { go: { inputSchema: z.object({ prompt: z.string() }), block: claude } } });

  const github = operatorGitHub({ operator: USER, token: "stand-in", apiUrl: api.url, outsideText });
  const heard = generator({
    name: "hearing-turn",
    model: READER,
    itemVisibility: HEADLESS,
    inputSchema: z.custom<MessageReceived>(),
    prompt: "You follow pull requests.",
    user: receivedMessagePrompt
  });
  const door = handler({ name: "follower-door", inputSchema: z.object({ message: z.string() }), execute: async () => "ok" });
  const follower = workerFlow(
    (installation) =>
      defineFlow({
        kind: "follower",
        configSchema: workerConfigSchema(),
        session: installation.session(),
        resources: { ...installation.resources, ...workerMessagesResources, ...subscriptionResources },
        actions: {
          respond: { inputSchema: z.object({ message: z.string() }), block: door, userMessage: (input: { message: string }) => input.message },
          ...((save) => ({ [save.name]: { inputSchema: save.inputSchema, block: save } }))(workerRoutineVerbs(installation).saveRoutine)
        },
        internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "follower", turn: heard }) } },
        task: { actions: { onTaskReceived: workerTaskEntry({ name: "follower-task", turn: door }) } }
      }),
    { roles: ["contributor"] }
  );

  const db = `${scratch}/host.db`;
  const indexDb = new Database(db);
  // The stores lay out the index's table as they open, after the flows are built.
  let opened: ReturnType<typeof createSQLiteScheduleIndex> | undefined;
  const real = () => (opened ??= createSQLiteScheduleIndex(indexDb));
  const index: ReturnType<typeof createSQLiteScheduleIndex> = {
    upsert: (entry) => real().upsert(entry),
    ensure: (entry) => real().ensure(entry),
    remove: (entry) => real().remove(entry),
    // Ten minutes on, so a poll saved a moment ago is due without the wait.
    claimDue: (now, limit) => real().claimDue(now + 10 * MINUTE, limit)
  };
  stripIntentOverrides();
  const base = createModelResolver();
  const reading = createAiSdkModelResolver(() => createOpenAI({ baseURL: `${model.url}/v1`, apiKey: "goal" }).chat("reader"));
  const modelResolver = Object.assign((id: string, block?: string) => (id === READER ? reading(id, block) : base(id, block)), base) as ModelResolver;
  let ticker: ScheduleTicker | undefined;
  const state = createFlowState({
    scheduler: { start: (started: ScheduleTicker) => ((ticker = started), { stop: async () => undefined }) },
    kits: [workforce({ routines: { providers: [github], poll: { index } } }), workItems(), gitHubKit({ provider: github, capPerHour: 10_000, poll: true })],
    folders: workforceFolders(workforceTree([{ id: "eng.follower", declared: { flow: "follower", description: "Follows threads." }, body: "" }])),
    fill: { [workforce.slots.workerFlows]: { follower } },
    flows: [agent(), coder()],
    stores: { default: { primary: sqliteStores({ filename: db }) } },
    modelResolver,
    logger: silentLogger,
    resolvePrincipal: (context: { source?: string; request?: Request }) => {
      if (context.request?.headers.get("authorization") === `Bearer ${process.env.CRON_SECRET}`) return { userId: "scheduler", orgId: ORG };
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : context.source === "webhook" ? { userId: "github-app", orgId: ORG } : null;
    },
    adapters: [
      createWebhookTransportAdapter({
        providers: { github: { verify: githubWebhookVerifier(SECRET), eventType: (_p, headers) => headers.get("x-github-event"), deliveryId: (_p, headers) => headers.get("x-github-delivery") ?? undefined } }
      })
    ]
  } as never);
  const router = (await state.getRouter()) as { POST(request: Request, context: { params: { path: string[] } }): Promise<Response> };
  const runtime = await state.getRuntime();
  closers.push(() => (indexDb.close(), state.dispose()));

  const post = (path: string[], body: string, headers: Record<string, string>) =>
    router.POST(new Request(`http://localhost/api/flows/${path.join("/")}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }), { params: { path } });
  const act = async (kind: string, sessionId: string, action: string, input: unknown) =>
    (await runAction({ flow: runtime.registry.get(kind) as FlowInstance, actionName: action, input, userId: USER, orgId: ORG, sessionId, stores: runtime.stores, runtimeConfig: { ...runtime.runtimeConfig, logger: silentLogger } } as never)) as { output?: any; error?: unknown };

  return {
    requests: model.requests,
    act,
    /** A follower's conversation, with a routine that hears `thread`. */
    async follow(thread: string): Promise<string> {
      const made = (await (await post(["follower", "sessions"], JSON.stringify({ userId: USER, state: { workerId: "eng.follower" } }), { "x-user": USER })).json()) as { session?: { id: string } };
      if (made.session === undefined) throw new Error(`setup: no follower session: ${JSON.stringify(made)}`);
      const saved = await act("follower", made.session.id, "saveRoutine", { trigger: { event: { provider: "github", thread: `github:${thread}`, interest: "everything here" } } });
      if (saved.output?.ok !== true) throw new Error(`setup: the routine on ${thread} was refused: ${JSON.stringify(saved.output ?? saved.error)}`);
      return made.session.id;
    },
    /** One webhook delivery, signed as GitHub signs it. */
    async push(event: string, id: string, payload: Json): Promise<void> {
      const body = JSON.stringify(payload);
      const signature = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
      const res = await post(["github-service", "webhooks", "github"], body, { "x-github-event": event, "x-github-delivery": id, "x-hub-signature-256": signature });
      if (!res.ok) throw new Error(`the webhook route answered ${res.status}: ${await res.text()}`);
    },
    /** Put issues on the polled repository, and run the app's own schedule tick. */
    async poll(found: Json[]): Promise<void> {
      issues = found;
      await ticker!.tick();
    },
    /** Wait until nothing runs. */
    async settled(): Promise<void> {
      const running = (r: { status: string; finalizedAtMs?: number | null }) => r.status === "in_progress" || (r.status !== "suspended" && r.finalizedAtMs == null);
      let quiet = 0;
      for (const deadline = Date.now() + 240_000; quiet < 5; await sleep(100)) {
        quiet = (await runtime.stores.request.list({})).some(running) ? 0 : quiet + 1;
        if (Date.now() > deadline) throw new Error("a request never finished");
      }
    },
    /** The values of a conversation's `outside-text` lines, as an app draws them. */
    async notices(sessionId: string): Promise<Json[]> {
      const requests = (await runtime.stores.request.list({ sessionId, withItems: true })) as Array<{ items?: Array<{ type: string; dataType?: string; value: Json }> }>;
      return requests.flatMap((request) => request.items ?? []).flatMap((item) => (item.type === "data" && item.dataType === "outside-text" ? [item.value] : []));
    },
    async close(): Promise<void> {
      for (const close of closers.reverse()) await close();
    }
  };
}

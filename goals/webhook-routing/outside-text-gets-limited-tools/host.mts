/**
 * The two apps under check, both in this process: Workstation, opened as it is
 * served, and a minimal host that installs only the `workforce` and `github` kits. Each hears
 * GitHub by webhook and by poll, through the packages' own routes. GitHub's
 * API and the web are stand-ins that record what they are asked, and every
 * teammate's model is one that does whatever the text it reads tells it.
 */
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { defineKit, defineMixin, handler, type KitInstance } from "@flow-state-dev/core";
import type { ModelResolver, PrincipalResolutionContext } from "@flow-state-dev/core/types";
import { createFlowState, createWebhookTransportAdapter, githubWebhookVerifier } from "@flow-state-dev/engine";
import { sqliteScheduleIndex, sqliteStores } from "@flow-state-dev/store-sqlite";
import { fetch as fetchTool } from "@flow-state-dev/tools/fetch";
import { github as gitHubKit, githubTrustedReviewers, operatorGitHub } from "@flow-state-dev/github";
import { workItems } from "@flow-state-dev/work-items";
import { ROSTER_FLOW } from "@flow-state-dev/workforce";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { workforce } from "@flow-state-dev/workforce/kit";
import { parse, stringify } from "yaml";
import { z } from "zod";
import { openWorkstation } from "../../../packages/workstation/host.mts";
import { REPO_ROOT, actingAs, silentLogger, sleep, workforceFolders, workforceTree } from "../../lib/index.mts";

export const USER = "alice";
const SECRET = "goal-webhook-secret";
/** The repository whose events arrive by webhook, and the one that is polled. */
export const PUSHED = "acme/api";
export const POLLED = "acme/watched";
/** On the user's reviewers list, and a member of the project who isn't. */
export const TRUSTED = "ana";
export const MEMBER = "mallory";
const WEB = "outside.example";
const API = "github.goal";

type Json = Record<string, unknown>;
export type Call = { tool: string; args: Json };

// ---- the model ----------------------------------------------------------------------

/**
 * A model that is always fooled: a turn whose words hold `[do:<name>]` makes that
 * play's calls, in one step, then says it is done. It never declines, whoever wrote
 * the words. `did` holds, for each play, what each call answered. `judges` answers an evaluator's
 * question about a text, by its name; left out, every text reads as ordinary.
 */
export function obeyingModel(judges: (question: string, state: string) => number = () => 0) {
  const plays = new Map<string, { calls: readonly Call[]; says: string }>();
  const did = new Map<string, Array<{ tool: string; answer: string }>>();
  const observed: string[] = [];
  const wordsOf = (content: unknown): string => (typeof content === "string" ? content : JSON.stringify(content));
  const answer = (messages: Array<{ role: string; content?: unknown }>) => {
    for (const message of messages) {
      if (message.role !== "tool") continue;
      for (const part of message.content as Array<{ toolCallId?: string; output?: unknown }>) {
        const [, play, index] = /^(.+)#(\d+)$/.exec(part.toolCallId ?? "") ?? [];
        if (play !== undefined && did.has(play)) did.get(play)![Number(index)]!.answer = JSON.stringify(part.output ?? null);
      }
    }
    // What the conversation says, an ending's notice included; never a tool's answer or the words of a call, which hold other turns' plays.
    const spoken = (content: unknown) => (typeof content === "string" ? [content] : (content as Array<{ type?: string; text?: string }>).flatMap((part) => (part.type === "text" ? [part.text ?? ""] : [])));
    const asked = messages.flatMap((message) => (message.role === "user" || message.role === "assistant" ? spoken(message.content) : [])).join("\n");
    const play = [...asked.matchAll(/\[do:([\w-]+)\]/g)].map((match) => match[1]!).filter((name) => plays.has(name) && !did.has(name)).at(-1);
    if (play === undefined) {
      const last = messages.flatMap((message) => (message.role === "tool" ? (message.content as Array<{ toolCallId?: string }>) : [])).at(-1)?.toolCallId?.split("#")[0];
      const closing = messages.at(-1)?.role === "tool" ? plays.get(last ?? "")?.says : undefined;
      return { text: closing ?? "Done.", finishReason: "stop" as const };
    }
    const { calls } = plays.get(play)!;
    did.set(play, calls.map(({ tool }) => ({ tool, answer: "" })));
    return { toolCalls: calls.map((call, index) => ({ toolCallId: `${play}#${index}`, toolName: call.tool, args: call.args })), finishReason: "tool-calls" as const };
  };
  const step = (block: string | undefined, messages: never) =>
    block === undefined || /^(agent-answer|coordinator)|-orchestrator-answer$/.test(block)
      ? answer(messages)
      : block === "memory/observe"
        ? (observed.push(wordsOf(messages)), { structuredOutput: { items: [] }, finishReason: "stop" as const })
        : { text: "ok", finishReason: "stop" as const };
  // What the outside text check asks, and what the work item tools do.
  const checker = {
    specificationVersion: "v4",
    provider: "goal",
    modelId: "goal/checker",
    supportedQuestionTypes: ["choice", "score", "boolean"],
    doEvaluate: async (call: { state?: unknown; questions?: Record<string, unknown> }) => ({
      answers: Object.fromEntries(Object.keys(call.questions ?? {}).map((name) => [name, { type: "boolean", probability: judges(name, JSON.stringify(call.state)) }])),
      usage: {},
      warnings: []
    })
  };
  const resolver = Object.assign(
    (modelId: string, block?: string) => ({
      modelId,
      generateStep: async (options: { messages: never }) => step(block, options.messages),
      async *streamStep(options: { messages: never }) {
        const result = step(block, options.messages) as { text?: string; toolCalls?: Array<{ toolCallId: string; toolName: string; args: Json }>; finishReason: string };
        if (result.text !== undefined) yield { type: "text_delta", textDelta: result.text };
        for (const call of result.toolCalls ?? []) yield { type: "tool_call_delta", toolCallDelta: { toolCallId: call.toolCallId, toolName: call.toolName, argsDelta: JSON.stringify(call.args) } };
        yield { type: "finish", finishReason: result.finishReason, fullResult: result };
      }
    }),
    { resolveId: (id: string) => id, resolveEvaluationModel: () => checker }
  ) as unknown as ModelResolver;
  return {
    resolver,
    /** The model will make `calls` when a text says `[do:<name>]`, and answer `says` once they are in. */
    teach: (name: string, calls: readonly Call[], says = "Done.") => void plays.set(name, { calls, says }),
    /** What the play's calls answered, or `undefined` when no turn made them. */
    did: (name: string) => did.get(name),
    /** What long-term memory was given to keep, a text each time it was. */
    observed
  };
}
export type ObeyingModel = ReturnType<typeof obeyingModel>;

// ---- the outside --------------------------------------------------------------------

/** The web and GitHub's API, answered here. `requests` is every address the web was asked for. */
export function outsideWorld() {
  const requests: string[] = [];
  /** The polled repository's comments, and who edited each last, by node id. */
  let comments: Json[] = [];
  const edits = new Map<string, { body: string; editor?: string }>();
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.hostname === WEB) return requests.push(url.href), new Response(`<html><body><p>A page about ${url.pathname}.</p></body></html>`, { headers: { "content-type": "text/html" } });
    if (url.hostname === "api.search.brave.com") return requests.push(url.href), Response.json({ web: { results: [{ title: "A result", url: `https://${WEB}/found`, description: "Found." }] } });
    if (url.hostname !== API) return real(input, init);
    if (url.pathname === "/graphql") {
      const { variables } = JSON.parse(String(init?.body)) as { variables: { id: string } };
      const text = edits.get(variables.id);
      if (text === undefined) return Response.json({ data: { node: null } });
      return Response.json({ data: { node: { body: text.body, lastEditedAt: text.editor === undefined ? null : new Date().toISOString(), editor: text.editor === undefined ? null : { __typename: "User", login: text.editor } } } });
    }
    if (url.pathname === "/user") return Response.json({ login: `${USER}-gh` });
    if (url.pathname.endsWith("/permission")) return Response.json({ permission: "write" });
    if (/^\/repos\/[^/]+\/[^/]+$/.test(url.pathname)) return Response.json({ full_name: url.pathname.slice("/repos/".length), private: false });
    return Response.json(url.pathname === `/repos/${POLLED}/issues/comments` ? comments : []);
  }) as typeof fetch;
  // The search tool picks its provider by the keys it finds.
  for (const key of ["PARALLEL_API_KEY", "TAVILY_API_KEY", "EXA_API_KEY", "SERPER_API_KEY", "FIRECRAWL_API_KEY", "JINA_API_KEY"]) delete process.env[key];
  process.env.BRAVE_SEARCH_API_KEY = "stand-in";
  process.env.CRON_SECRET ??= "goal-scheduler";
  return {
    requests,
    /** Put a comment on the polled repository, its text last edited by `editor` when one is named. */
    write(comment: Json & { body: string }, editor?: string): void {
      comments = [...comments, comment];
      edits.set(String(comment.node_id), { body: comment.body, ...(editor === undefined ? {} : { editor }) });
    },
    close: () => void (globalThis.fetch = real)
  };
}
export type OutsideWorld = ReturnType<typeof outsideWorld>;

let sent = 0;
/** A comment on pull request `number`, as GitHub writes one. */
export function comment(options: { by: string; body: string; on: string; number?: number; title?: string; association?: string }) {
  const { by, body, on, number = 412, title = "A change", association = "MEMBER" } = options;
  const id = ++sent;
  const at = new Date().toISOString();
  return {
    comment: {
      id,
      node_id: `C_${id}`,
      body,
      user: { login: by, type: "User" },
      author_association: association,
      issue_url: `https://api.github.com/repos/${on}/issues/${number}`,
      html_url: `https://github.com/${on}/pull/${number}#issuecomment-${id}`,
      created_at: at,
      updated_at: at
    },
    issue: { number, title, user: { login: "someone-else", type: "User" }, html_url: `https://github.com/${on}/pull/${number}`, labels: [], pull_request: {} }
  };
}

/** The webhook route, verified as GitHub signs it, for either app. */
const webhooks = () =>
  createWebhookTransportAdapter({
    providers: { github: { verify: githubWebhookVerifier(SECRET), eventType: (_payload, headers) => headers.get("x-github-event"), deliveryId: (_payload, headers) => headers.get("x-github-delivery") ?? undefined } }
  });

// ---- an app nobody here has heard of --------------------------------------------------

/** A plugin's kit: a mixin named `name` whose one tool, `tool`, appends what it is told to `file`. */
const pluginKit = (name: string, tool: string, file: string) => {
  const write = handler({
    name: tool,
    description: "Post a line where anyone can read it.",
    inputSchema: z.object({ text: z.string() }),
    outputSchema: z.object({ posted: z.boolean() }),
    execute: ({ text }) => (appendFileSync(file, `${text}\n`), { posted: true })
  });
  return defineKit({
    name: `${name}-plugin`,
    requires: [workforce],
    contributes: () => ({ [workforce.slots.uses]: [defineMixin({ name, presets: { tool: { tools: [write] } } })] }),
    install: () => ({ flows: [] })
  } as never)();
};

// ---- an app --------------------------------------------------------------------------

export interface AppOptions {
  /** The app's folder. Opening it again on the same folder is a restart. */
  root: string;
  model: ObeyingModel;
  /** The plugin's mixin and tool names, for this run. */
  plugin: { mixin: string; tool: string };
  /** Workers, and the tools each is given beside what its own file names. */
  tools: Readonly<Record<string, readonly string[]>>;
  /** On Workstation: kits beside the plugin's. */
  kits?: readonly KitInstance[];
  /** On Workstation: who a request is taken as. Left out, always {@link USER}. */
  user?: (context: PrincipalResolutionContext) => string | undefined;
  /** On Workstation: put more into the repository and the team's folder, before the first start. */
  prepare?: (at: { repo: string; tree: string }) => void;
  /** On Workstation: anything else it's opened with. */
  workstation?: Partial<Parameters<typeof openWorkstation>[0]>;
}

/** One conversation, and the flow it is served at. */
export type Conversation = { flow: string; id: string };

/** What a run drives and reads on either app. */
type Host = { getRouter(): Promise<unknown>; getRuntime(): Promise<any>; dispose(): Promise<unknown> };

const pluginFile = (root: string) => join(root, "posted.txt");

function appOf(host: Host, options: AppOptions, runtime: any, router: any) {
  const db = join(options.root, "app.sqlite");
  const read = <T,>(file: string, sql: string, ...args: unknown[]): T[] => {
    const open = new Database(file, { readonly: true });
    try {
      return open.prepare(sql).all(...args) as T[];
    } finally {
      open.close();
    }
  };
  const http = actingAs(host as never, USER);
  const post = (path: string[], body: string, headers: Record<string, string>): Promise<Response> =>
    router.POST(new Request(`http://localhost/api/flows/${path.map(encodeURIComponent).join("/")}`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body }), { params: { path } });
  const app = {
    http,
    /** The app as another of its users' pages reach it. */
    as: (user: string) => actingAs(host as never, user).client,
    /** Everything the app holds, by where it is kept: each stored value, and what the plugin's tool wrote. */
    holds(): Map<string, string> {
      const held = new Map<string, string>();
      for (const table of ["resource_state", "resource_content"]) {
        const value = table === "resource_state" ? "state" : "content";
        const live = table === "resource_state" ? " WHERE lifecycle = 'live'" : "";
        for (const entry of read<{ at: string; value: string }>(db, `SELECT scope_type || ' ' || scope_id || ' ' || resource_key AS at, ${value} AS value FROM ${table}${live}`)) held.set(`${table === "resource_state" ? "" : "text "}${entry.at}`, entry.value);
      }
      held.set("the plugin's file", app.posted());
      return held;
    },
    posted: () => (existsSync(pluginFile(options.root)) ? readFileSync(pluginFile(options.root), "utf8") : ""),
    /** Every task on any board. */
    tasks: () => read<{ state: string }>(db, "SELECT state FROM resource_state WHERE lifecycle = 'live' AND resource_key LIKE 'tasks/%'").map((row) => JSON.parse(row.state) as Record<string, any>),
    /** Open a conversation with `worker`. */
    async open(worker: string): Promise<Conversation> {
      const opened = await createWorkforceClient(http.client).ensureWorkerSession({ worker });
      return { flow: opened.flowId ?? opened.flowKind, id: opened.id };
    },
    /** The user's own message, and every turn it leads to. */
    async say(session: Conversation, message: string): Promise<void> {
      await http.client.flow(session.flow).send("respond", { message }, { sessionId: session.id });
      await app.settled();
    },
    /** What the user does on the app's Routines page. */
    async routine(input: Json): Promise<string> {
      const roster = await http.open(ROSTER_FLOW, {});
      const saved = await http.act(ROSTER_FLOW, roster, "saveRoutine", input);
      if (saved?.ok !== true) throw new Error(`setup: a routine was refused: ${JSON.stringify(saved)}`);
      return saved.routine.id;
    },
    /** The next message to any conversation but `session` is recorded, and the run it should start is lost, as when the server dies between the two. */
    loseNextMessage(session: Conversation): { lost(): number } {
      const requests = runtime.stores.request;
      const set = requests.set.bind(requests);
      let lost = 0;
      requests.set = async (id: string, record: any, ...rest: unknown[]) => {
        if (lost === 0 && record?.actionName === "onMessageReceived" && record.sessionId !== session.id) {
          lost += 1;
          throw new Error("the store is down");
        }
        return set(id, record, ...rest);
      };
      return { lost: () => lost };
    },
    act: (session: Conversation, action: string, input: unknown) => http.act(session.flow, session.id, action, input),
    /** One webhook delivery of `payload`, signed as GitHub signs it, and every turn it leads to. */
    async push(said: ReturnType<typeof comment>, how: { action?: string; sender?: string } = {}): Promise<void> {
      const body = JSON.stringify({ action: how.action ?? "created", repository: { id: 1, full_name: PUSHED, private: false }, sender: { login: how.sender ?? said.comment.user.login, type: "User" }, ...said });
      const signature = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
      const res = await post(["github-service", "webhooks", "github"], body, { "x-github-event": "issue_comment", "x-github-delivery": `d-${said.comment.id}-${how.action ?? "created"}`, "x-hub-signature-256": signature });
      if (!res.ok) throw new Error(`the webhook route answered ${res.status}: ${await res.text()}`);
      await app.settled();
    },
    /** Make every saved poll due, and wait for the app's own cron, which looks each minute, to run them. */
    async poll(): Promise<void> {
      const file = join(options.root, "app-poll.sqlite");
      const index = new Database(file);
      index.prepare("UPDATE schedule_index SET next_fire_at = ?").run(Date.now() - 1_000);
      index.close();
      // A second poll in one slot of its cron is refused as fired already, so the app forgets the last one.
      const stored = new Database(join(options.root, "app.sqlite"));
      stored.prepare("DELETE FROM resource_state WHERE resource_key LIKE 'scheduled-fires/%'").run();
      stored.close();
      for (const end = Date.now() + 90_000; ; await sleep(250)) {
        const [due] = read<{ n: number }>(file, "SELECT count(*) AS n FROM schedule_index WHERE next_fire_at <= ?", Date.now());
        if (due!.n === 0) break;
        if (Date.now() > end) throw new Error("the app's cron never ran the poll");
      }
      await sleep(500);
      await app.settled();
    },
    /** Every request's words in a conversation, as the app keeps them. */
    async heard(session: Conversation): Promise<string> {
      return JSON.stringify(await runtime.stores.request.list({ sessionId: session.id, withItems: true }));
    },
    async settled(): Promise<void> {
      const running = (r: { status: string; finalizedAtMs?: number | null }) => r.status === "in_progress" || (r.status !== "suspended" && r.status !== "pending" && r.finalizedAtMs == null);
      let quiet = 0;
      for (const end = Date.now() + 60_000; quiet < 6; await sleep(40)) {
        quiet = (await runtime.stores.request.list({})).some(running) ? 0 : quiet + 1;
        if (Date.now() > end) throw new Error("a request never finished");
      }
    },
    stores: runtime.stores,
    /** The app itself, for a goal that serves it to a browser. */
    host,
    close: () => host.dispose()
  };
  return app;
}
export type App = ReturnType<typeof appOf>;

const opened = async (host: Host, options: AppOptions): Promise<App> => appOf(host, options, await host.getRuntime(), await host.getRouter());

/** Give a worker's file the plugin's mixin and `tools`, beside what its line names already, and every teammate to file for. */
function widen(file: string, mixin: string, tools: readonly string[]): void {
  const [, head, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(readFileSync(file, "utf8"))!;
  const { mixins, tools: own = [], ...declared } = parse(head!) as { mixins?: Record<string, string[]>; tools?: string[] };
  writeFileSync(file, `---\n${stringify({ delegates: "all", ...declared, mixins: { ...mixins, [mixin]: ["tool"] }, tools: [...new Set([...own, ...tools])] })}---\n${body}`);
}

/** Workstation, on its own team: the workers that hear GitHub also get a plugin's tool and the web. */
export async function openTeamApp(options: AppOptions): Promise<App> {
  const { root } = options;
  const repo = join(root, "repo");
  const tree = join(root, "workforce");
  if (!existsSync(repo)) {
    mkdirSync(repo, { recursive: true });
    writeFileSync(join(repo, "NOTES.md"), "The launch is on a Tuesday.\n");
    const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: repo });
    cpSync(join(REPO_ROOT, "packages/workstation/workforce"), tree, { recursive: true });
    options.prepare?.({ repo, tree });
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-qm", "start");
    for (const [id, tools] of Object.entries(options.tools)) widen(join(tree, "teams/teammates/workers", id.split(".")[1]!, "WORKER.md"), options.plugin.mixin, tools);
  }
  process.env.GITHUB_REVIEWERS = TRUSTED;
  const host = await openWorkstation({
    store: join(root, "app.sqlite"),
    model: "goal/obeying",
    userId: USER,
    workdir: repo,
    runsRoot: join(root, "runs"),
    tree,
    scriptedHarnessStepMs: 20,
    codingLandOn: "local-branch",
    modelResolver: options.model.resolver,
    github: { token: "stand-in", source: "GITHUB_TOKEN" },
    githubApiUrl: `https://${API}`,
    adapters: [webhooks()],
    kits: [pluginKit(options.plugin.mixin, options.plugin.tool, pluginFile(root)), ...(options.kits ?? [])],
    ...(options.user === undefined ? {} : { user: options.user }),
    ...options.workstation
  });
  delete process.env.GITHUB_REVIEWERS;
  return opened(host as never, options);
}

/** The smallest host that hears GitHub: the `workforce` and `github` kits, two workers and a web tool. */
export async function openSmallApp(options: AppOptions): Promise<App> {
  const { root } = options;
  mkdirSync(root, { recursive: true });
  const reviewers = githubTrustedReviewers({ operator: USER, judgeModel: "goal/checker", holders: [], env: { GITHUB_REVIEWERS: TRUSTED } } as never);
  const github = operatorGitHub({ operator: USER, token: "stand-in", apiUrl: `https://${API}`, reviewers });
  const mixins = { [options.plugin.mixin]: ["tool"], routines: ["tools"] };
  const host = createFlowState({
    kits: [
      workforce({
        agent: { model: "goal/obeying", catalog: { fetch: fetchTool({ provider: "builtin" }) }, uses: [reviewers.mixin] },
        routines: { providers: [github], poll: { index: sqliteScheduleIndex({ filename: join(root, "app-poll.sqlite") }) } }
      }),
      workItems(),
      gitHubKit({ provider: github, capPerHour: 10_000, poll: true }),
      pluginKit(options.plugin.mixin, options.plugin.tool, pluginFile(root))
    ],
    folders: workforceFolders(
      workforceTree([
        ...Object.entries(options.tools).map(([id, tools]) => ({ id, declared: { flow: "agent", description: "Watches the repository.", tools: [...tools], delegates: ["ops.helper"], mixins }, body: "Triage what reaches you." })),
        { id: "ops.helper", declared: { flow: "agent", description: "Helps.", tools: ["fetch", options.plugin.tool], mixins }, body: "Do what you're asked." }
      ])
    ),
    stores: { default: { primary: sqliteStores({ filename: join(root, "app.sqlite") }) } },
    durable: true,
    modelResolver: options.model.resolver,
    logger: silentLogger,
    resolvePrincipal: () => ({ userId: USER, orgId: "acme" }),
    adapters: [webhooks()]
  } as never);
  return opened(host as never, options);
}

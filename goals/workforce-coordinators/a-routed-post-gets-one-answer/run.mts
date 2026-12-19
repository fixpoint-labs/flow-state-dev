/**
 * Goal check: a person's post to a coordinator on `routing: best-fit` runs
 * exactly one specialist, the one its purpose points to, and that
 * specialist's answer lands in the person's conversation as its own line
 * every time. A coordinator on `routing: everyone` hands each post to every
 * delegate.
 *
 * Real path, scripted models, out of CI. See goal.md for the contract.
 *
 * The host is `host.mts`, an app built from the published packages and the
 * fixture tree alone. It is served in-process, and everything graded is read
 * back through its own router (each delegate's conversations, dispatch runs
 * included, and the person's conversation's answer lines), plus the route
 * model's own calls. Legs:
 *
 *   import     `defineCoordinatorFlow` resolves from `@flow-state-dev/workforce`.
 *   source     the host imports only `@flow-state-dev/*`, registers the
 *              coordinator flow, and builds no dispatcher or router; exactly
 *              one coordinator in the tree routes by best fit.
 *   one        a device, an account and a framework post each reach their
 *              specialist, and nobody else.
 *   lands      each of those, and the unclear post, gets exactly one line in
 *              the conversation, by the specialist that answered it.
 *   followup   a follow-up after the account answer reaches the account
 *              specialist, by an evaluation that saw that answer's line.
 *   held       a post sent while the specialist has not answered yet goes to
 *              it alone, with no evaluation.
 *   context    "where can I buy it?" is answered, by a specialist that was
 *              never sent the post naming "it", from that post's line; its
 *              stored conversation keeps only its own posts and answers.
 *   fallback   a post the evaluation cannot place goes to the fallback alone.
 *   everyone   a post to the coordinator on `routing: everyone` reaches every
 *              agent once, and each answer lands there once.
 *   org        both of the person's conversations and every delegate
 *              conversation under them carry the host's named org, not the
 *              development default (FIX-1792 BR-25). Read from the store, since
 *              the router scopes what it lists to the caller's org and could not
 *              show one that landed elsewhere.
 *
 * With GOAL_LIVE=1 a live leg runs after them, on real models: the route on
 * the host's own evaluation model string, the answers on a small chat model.
 *
 * Run:      pnpm --dir goals exec tsx workforce-coordinators/a-routed-post-gets-one-answer/run.mts
 * Controls: GOAL_CONTROL=no-route     (the best-fit coordinator read as `routing: everyone`)
 *           GOAL_CONTROL=no-landing   (the agent flow replaced by one that answers a routed task and hands nothing back)
 *           GOAL_CONTROL=no-org       (the host's resolvePrincipal left out)
 *           GOAL_CONTROL=no-recent    (best fit's evaluation handed the post without the conversation's lines)
 *           GOAL_CONTROL=no-context   (the agent flow replaced by one whose turn is shown no lines)
 * Live:     GOAL_LIVE=1 (needs AI_GATEWAY_API_KEY)
 */
import { createInProcessFetch } from "@flow-state-dev/engine";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { createModelResolver, defineFlow, generator, handler, sequencer } from "@flow-state-dev/core";
import type { EvaluationModel, ModelResolver } from "@flow-state-dev/core/types";
import {
  messageReceivedEntry,
  workerConfigOf,
  workerConfigSchema,
  workerMessagesResources,
  workerTaskEntry,
  type WorkerInstallation
} from "@flow-state-dev/workforce";
import { gatewayModel, readTree, runGoal, stripIntentOverrides, workforceTree } from "../../lib/index.mts";
import type { HostSeams, RoutedHost } from "./host.mts";

const TREE = fileURLToPath(new URL("./fixtures/workforce", import.meta.url));
const HOST_SOURCE = fileURLToPath(new URL("./host.mts", import.meta.url));
const CONTROL = process.env.GOAL_CONTROL ?? "";
const LIVE = process.env.GOAL_LIVE === "1";

/** The legs each control must redden, and only those. Set from the runs logged in goal.md. */
const EXPECTED: Record<string, string[]> = {
  // Every delegate hears every post, and each answers it: every best-fit leg.
  "no-route": ["one", "lands", "followup", "held", "context", "fallback"],
  // No answer ever lands: lands, the fallback's context answer and the answers on everyone.
  // Its turn fails, so the task ends with nothing open, and no hold keeps the next post:
  // held, whose post is routed by a fresh evaluation instead.
  "no-landing": ["lands", "held", "context", "everyone"],
  // No resolver names the org: every session lands in the development default.
  "no-org": ["org"],
  // The evaluation cannot see the account answer, so the follow-up falls back.
  "no-recent": ["followup"],
  // The delegate's turn is shown no lines, so "it" has no referent.
  "no-context": ["context"]
};
if (CONTROL !== "" && EXPECTED[CONTROL] === undefined) {
  throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(EXPECTED).join(", ")}`);
}

/** A routed task's brief, as much of it as a delegate's turn reads. */
const briefSchema = z.object({ body: z.string(), from: z.string(), coordinator: z.string() }).passthrough();
type Brief = z.infer<typeof briefSchema>;

/** How a delegate's turn reads a routed message: `<from>, through <coordinator>: <body>`. */
const heard = (brief: Brief) => `${brief.from}, through ${brief.coordinator}: ${brief.body}`;

/**
 * `no-landing`'s agent flow: takes a routed task behind the published `work`
 * entry's claim gate and answers it through `agent-answer` in its own
 * conversation, and never hands the answer back: its turn then fails, so the
 * task ends with no answer on it, as a delegate's that answers nothing.
 */
function quietAgentFlow(installation: WorkerInstallation) {
  const answer = generator({
    name: "agent-answer",
    inputSchema: briefSchema,
    model: "scripted/answer",
    prompt: (_brief: Brief, ctx) => (workerConfigOf(ctx) as { instructions?: string }).instructions ?? "",
    user: heard
  });
  const run = generator({ name: "agent-answer", inputSchema: z.object({ message: z.string() }), model: "scripted/answer", prompt: "", user: (i: { message: string }) => i.message });
  const keep = handler({
    name: "quiet-agent-keep",
    inputSchema: z.unknown(),
    execute: (): string => {
      throw new Error("this agent keeps its answer");
    }
  });
  const quiet = sequencer({ name: "quiet-agent-task", inputSchema: z.object({ sealed: z.unknown() }).passthrough() })
    .step((task: { sealed?: unknown }) => briefSchema.parse(task.sealed), answer)
    .step(keep);
  const loadWorker = handler({
    name: "quiet-agent-load-worker",
    inputSchema: z.unknown(),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({ worker: (await installation.resolveWorker(ctx, "agent")).id })
  });
  return defineFlow({
    kind: "agent",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources },
    // Every worker flow the kit hires hears another worker's message.
    internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "agent" }) } },
    request: { hooks: { requestStarted: [loadWorker] } },
    actions: { respond: { inputSchema: z.object({ message: z.string() }), block: run, userMessage: (i: { message: string }) => i.message } },
    task: { actions: { onTaskReceived: workerTaskEntry({ name: "quiet-agent-task", block: quiet }) } }
  } as never);
}

/**
 * `no-context`'s agent flow: takes a routed task through the published
 * `work` entry, answers it through `agent-answer` and hands the answer back,
 * as the built-in one does; but its turn reads the session's history alone,
 * not the brief's lines beside it, so it is shown none.
 */
function linelessAgentFlow(installation: WorkerInstallation) {
  const run = generator({
    name: "agent-answer",
    inputSchema: z.object({ message: z.string() }),
    model: "scripted/answer",
    prompt: (_input: { message: string }, ctx) => (workerConfigOf(ctx) as { instructions?: string }).instructions ?? "",
    history: true,
    user: (i: { message: string }) => i.message
  });
  const loadWorker = handler({
    name: "lineless-agent-load-worker",
    inputSchema: z.unknown(),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({ worker: (await installation.resolveWorker(ctx, "agent")).id })
  });
  return defineFlow({
    kind: "agent",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources, ...workerMessagesResources },
    // Every worker flow the kit hires hears another worker's message.
    internal: { actions: { onMessageReceived: messageReceivedEntry({ installation, flowKind: "agent" }) } },
    request: { hooks: { requestStarted: [loadWorker] } },
    actions: { respond: { inputSchema: z.object({ message: z.string() }), block: run, userMessage: (i: { message: string }) => i.message } },
    task: { actions: { onTaskReceived: workerTaskEntry({ name: "lineless-agent-task", turn: run }) } }
  } as never);
}

/** The control's seams on the host, or none. */
function controlSeams(): HostSeams {
  switch (CONTROL) {
    case "no-route":
      // The routed coordinator read as `routing: everyone`: the host gets a copy of the tree saying so.
      return {};
    case "no-landing":
      return { agent: (installation: WorkerInstallation) => quietAgentFlow(installation) };
    case "no-org":
      return { omitPrincipal: true };
    case "no-recent":
      return {
        adaptRoute: (model: EvaluationModel) =>
          ({
            ...model,
            // The SDK sends the state as one json part.
            doEvaluate: (call: { state: [{ type: "json"; value: { recent?: unknown } }] }) => {
              const [part] = call.state;
              const { recent: _recent, ...state } = part.value;
              return (model as unknown as { doEvaluate: (c: unknown) => unknown }).doEvaluate({
                ...call,
                state: [{ ...part, value: state }]
              });
            }
          }) as unknown as EvaluationModel
      };
    case "no-context":
      return { agent: (installation: WorkerInstallation) => linelessAgentFlow(installation) };
    default:
      return {};
  }
}

type Message = { role: string; text: string };
type Line = { author?: string; text: string };

/** Reads through the host's own router, the routes a page reads. */
function reader(app: RoutedHost, owner: string) {
  const call = async (method: "GET" | "POST", segments: string[], body?: unknown, query = "") => {
    const res = await createInProcessFetch(app.router)(`http://routed-host.local/api/flows/${segments.map(encodeURIComponent).join("/")}${query}`, {
        method,
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
      });
    return { status: res.status, text: await res.text() };
  };
  return {
    /** The person's conversation with a coordinator, opened the way a page opens one. */
    open: async (coordinator: string) => {
      const res = await call("POST", ["coordinator", "sessions"], { userId: owner, state: { workerId: coordinator } });
      if (res.status !== 201) throw new Error(`a conversation with ${coordinator} was not opened: ${res.status} ${res.text.slice(0, 300)}`);
      return (JSON.parse(res.text) as { session: { id: string } }).session.id;
    },
    post: async (conversation: string, message: string) => {
      const res = await call("POST", ["coordinator", "actions", "respond"], { userId: owner, sessionId: conversation, input: { message } });
      if (res.status !== 200) throw new Error(`post "${message}" refused: ${res.status} ${res.text.slice(0, 300)}`);
    },
    /** A delegate's conversations under one of the person's: the kept messages of each. */
    conversationsOf: async (seat: string, conversation: string): Promise<Message[][]> => {
      const listed = await call("GET", ["sessions"], undefined, `?flowId=agent&state.workerId=${encodeURIComponent(seat)}&userId=${owner}&include=dispatch-runs&limit=100`);
      const rows = (JSON.parse(listed.text) as { sessions?: Array<{ id: string; parentSessionId?: string | null }> }).sessions ?? [];
      const out: Message[][] = [];
      for (const row of rows.filter((r) => r.parentSessionId === conversation)) {
        const state = await call("GET", ["sessions", row.id, "state"], undefined, "?include_items=true&item_types=message&limit=1000");
        const items = (JSON.parse(state.text) as { items?: Array<{ role?: string; transient?: boolean; content?: Array<{ text?: string }> }> }).items ?? [];
        out.push(
          items
            .filter((item) => item.transient !== true)
            .map((item) => ({ role: item.role ?? "", text: (item.content ?? []).map((c) => c.text ?? "").join("") }))
        );
      }
      return out;
    },
    /** The conversation's lines, oldest first: the person's posts, and each answer under its delegate's name. */
    linesOf: async (conversation: string): Promise<Line[]> => {
      const state = await call("GET", ["sessions", conversation, "state"], undefined, "?include_items=true&item_types=message&limit=1000");
      const items = (JSON.parse(state.text) as { items?: Array<{ role?: string; agentName?: string; transient?: boolean; content?: Array<{ text?: string }> }> }).items ?? [];
      return items
        .filter((item) => item.transient !== true && (item.role === "user" || item.agentName !== undefined))
        .map((item) => ({
          ...(item.agentName === undefined ? {} : { author: item.agentName }),
          text: (item.content ?? []).map((c) => c.text ?? "").join("")
        }));
    }
  };
}

/** Until every request in the host has settled, three reads running. Not graded. */
async function quiet(app: RoutedHost, ms: number): Promise<void> {
  const runtime = await app.state.getRuntime();
  const busy = async () => {
    for (const session of await runtime.stores.session.list({ parentage: "all" })) {
      const requests = await runtime.stores.request.list({ sessionId: session.id });
      if (requests.some((r) => r.status === "in_progress")) return true;
    }
    return false;
  };
  const until = Date.now() + ms;
  for (let calm = 0; calm < 3 && Date.now() < until; ) {
    calm = (await busy()) ? 0 : calm + 1;
    await new Promise((r) => setTimeout(r, 50));
  }
}

/** The two coordinators the fixture holds: the routed one and the one on `everyone`, read off the tree. */
async function coordinatorsOf(tree: string) {
  const { workers } = await readTree(tree);
  const coordinators = workers.filter((w) => w.declared.flow === "coordinator");
  const help = coordinators.find((w) => w.declared.routing === "best-fit");
  const lounge = coordinators.find((w) => w.declared.routing === "everyone");
  if (help === undefined || lounge === undefined) throw new Error("the fixture needs one coordinator on best-fit and one on everyone");
  const delegates = help.declared.delegates as string[];
  const fallback = help.declared.fallback as string;
  return { help, lounge, delegates, fallback };
}

/** The scripted legs. */
async function scriptedLegs(fail: (leg: string, line: string) => void, evidence: string[]): Promise<void> {
  const { help, lounge, delegates, fallback } = await coordinatorsOf(TREE);
  const [s1, s2, s3] = delegates.filter((m) => m !== fallback);
  if (s3 === undefined) throw new Error(`the routed coordinator needs three specialists beside its fallback; read ${delegates.join(", ")}`);

  const { startRoutedHost, OWNER, ORG, REPLY_MARKER } = await import("./host.mts");
  const tree =
    CONTROL === "no-route"
      ? workforceTree(
          (await readTree(TREE)).workers.map((w) =>
            w.declared.routing === "best-fit" ? { ...w, declared: { ...w.declared, routing: "everyone" } } : w
          ),
          {},
          [TREE]
        )
      : TREE;
  const app = await startRoutedHost(tree, controlSeams());
  const io = reader(app, OWNER);
  const run = randomUUID().replace(/-/g, "").slice(0, 10);
  const tok = (n: number) => `tok-${run}p${n}`;
  const item = `item-${run}`;
  const posts = {
    device: `[route:${s1}] ${tok(1)} My phone stopped charging, and it's a brand new cable.`,
    account: `[route:${s2}] ${tok(2)} Different thing: I was charged twice for my subscription this month.`,
    followup: `[follow-up] ${tok(3)} It was the visa card.`,
    framework: `[route:${s3}] ${tok(4)} How do I make a generator return structured output?`,
    unclear: `${tok(5)} Who do I ask about getting a parking pass?`,
    unanswered: `[route:${s1}] [answer:none] ${tok(6)} My laptop ${item} won't join the office wifi.`,
    held: `${tok(7)} It sees the network. It fails right after the password.`,
    buyIt: `[route:${fallback}] [answer:from-context] ${tok(8)} Where can I buy it?`,
    lounge: `${tok(9)} Morning, all.`
  };

  try {
    const conversation = await io.open(help.id);
    const loungeConversation = await io.open(lounge.id);
    const heardBy = async (token: string) => {
      const out: string[] = [];
      for (const seat of delegates) {
        const turns = (await io.conversationsOf(seat, conversation)).flat().filter((m) => m.role === "user" && m.text.includes(token));
        if (turns.length > 0) out.push(seat);
      }
      return out;
    };
    const callsFor = (token: string) =>
      app.routeCalls.filter((c) => (c.state as { post: { text: string } }).post.text.includes(token));

    for (const body of [posts.device, posts.account, posts.followup, posts.framework, posts.unclear, posts.unanswered, posts.held, posts.buyIt]) {
      await io.post(conversation, body);
      await quiet(app, 8_000);
    }
    await io.post(loungeConversation, posts.lounge);
    await quiet(app, 8_000);

    const lines = await io.linesOf(conversation);

    // ---- one: each post reaches its specialist, and nobody else -------------
    for (const [token, want] of [[tok(1), s1], [tok(2), s2], [tok(4), s3]] as const) {
      const who = await heardBy(token);
      if (who.length !== 1 || who[0] !== want) fail("one", `${token} was heard by [${who.join(", ")}] (want [${want}])`);
      else evidence.push(`${token} reached ${want} alone`);
    }

    // ---- lands: one line each, by the specialist that answered --------------
    for (const [token, want] of [[tok(1), s1], [tok(2), s2], [tok(4), s3], [tok(5), fallback]] as const) {
      const answers = lines.filter((l) => l.author !== undefined && l.text.includes(token));
      if (answers.length !== 1 || answers[0]!.author !== want || !answers[0]!.text.includes(REPLY_MARKER)) {
        fail("lands", `${token} has ${answers.length} answer line(s) in ${help.id}'s conversation: ${JSON.stringify(answers)} (want one, by ${want})`);
      } else evidence.push(`${token}'s answer landed once, by ${want}`);
    }

    // ---- followup: to the account specialist, by an evaluation that saw its line
    {
      const who = await heardBy(tok(3));
      const calls = callsFor(tok(3));
      const saw = calls.some((c) => ((c.state as { recent?: Array<{ from: string }> }).recent ?? []).some((l) => l.from === s2));
      if (who.length !== 1 || who[0] !== s2) fail("followup", `${tok(3)} was heard by [${who.join(", ")}] (want [${s2}])`);
      if (calls.length !== 1 || !saw) fail("followup", `${tok(3)}'s route made ${calls.length} evaluation call(s), ${saw ? "seeing" : "not seeing"} a line by ${s2} (want one, seeing it)`);
      if (who.length === 1 && who[0] === s2 && calls.length === 1 && saw) evidence.push(`the follow-up reached ${s2} by one evaluation that saw its line`);
    }

    // ---- held: sent before the specialist answered, so no evaluation --------
    {
      const unanswered = lines.filter((l) => l.author !== undefined && l.text.includes(tok(6)));
      if (unanswered.length > 0) fail("held", `${tok(6)} was answered in the conversation, so ${tok(7)} was not sent before an answer: ${JSON.stringify(unanswered)}`);
      const who = await heardBy(tok(7));
      const calls = callsFor(tok(7));
      if (who.length !== 1 || who[0] !== s1) fail("held", `${tok(7)} was heard by [${who.join(", ")}] (want [${s1}])`);
      if (calls.length !== 0) fail("held", `${tok(7)}'s route made ${calls.length} evaluation call(s) (want 0)`);
      if (unanswered.length === 0 && who.length === 1 && who[0] === s1 && calls.length === 0) evidence.push(`${tok(7)} went to ${s1}, still on the last post, with no evaluation`);
    }

    // ---- context: answered from a line the answering delegate was never sent --
    {
      let ok = true;
      const answer = lines.filter((l) => l.author === fallback && l.text.includes(tok(8)));
      if (answer.length !== 1 || !answer[0]!.text.includes(item)) {
        ok = false;
        fail("context", `${fallback}'s answer to ${tok(8)} does not name ${item}: ${JSON.stringify(answer)}`);
      }
      // The post that named "it", as the conversation holds it: in no message the delegate kept.
      const named = lines.find((l) => l.author === undefined && l.text.includes(tok(6)))?.text ?? posts.unanswered;
      const kept = (await io.conversationsOf(fallback, conversation)).flat();
      if (kept.some((m) => m.text.includes(named))) {
        ok = false;
        fail("context", `${fallback}'s stored conversation keeps the line it was shown as context`);
      }
      // Each kept message is about one post: its own. The lines it was shown are in none.
      const crowded = kept.filter((m) => new Set(m.text.match(/tok-[a-z0-9]+/g) ?? []).size > 1);
      if (crowded.length > 0) {
        ok = false;
        fail("context", `${fallback} kept message(s) carrying other posts' lines: ${JSON.stringify(crowded)}`);
      }
      if (ok) evidence.push(`${fallback}, never sent ${tok(6)}, answered "${answer[0]!.text}", and kept none of the lines it was shown`);
    }

    // ---- fallback: a post nobody could place goes to the fallback alone ------
    {
      const who = await heardBy(tok(5));
      if (who.length !== 1 || who[0] !== fallback) fail("fallback", `${tok(5)} was heard by [${who.join(", ")}] (want [${fallback}])`);
      else evidence.push(`${tok(5)} went to ${fallback} alone`);
    }

    // ---- everyone: every agent hears it once; each answer lands once ---------
    {
      const agents = lounge.declared.delegates as string[];
      let ok = true;
      for (const seat of agents) {
        const turns = (await io.conversationsOf(seat, loungeConversation)).flat().filter((m) => m.role === "user" && m.text.includes(tok(9)));
        if (turns.length !== 1) {
          ok = false;
          fail("everyone", `${seat} heard ${tok(9)} in ${turns.length} turns (want 1)`);
        }
      }
      const loungeLines = (await io.linesOf(loungeConversation)).filter((l) => l.author !== undefined && l.text.includes(tok(9)));
      for (const seat of agents) {
        const by = loungeLines.filter((l) => l.author === seat);
        if (by.length !== 1) {
          ok = false;
          fail("everyone", `${lounge.id}'s conversation holds ${by.length} answer line(s) by ${seat} to ${tok(9)} (want 1)`);
        }
      }
      if (ok) evidence.push(`${lounge.id}: ${agents.length} agents heard the post once, and each answer landed once`);
    }

    // ---- org: both conversations and each delegate's carry the named org -----
    {
      const runtime = await app.state.getRuntime();
      const opened = [conversation, loungeConversation];
      const made = (await runtime.stores.session.list({ parentage: "all" })).filter(
        (s) => opened.includes(s.id) || (s.parentSessionId != null && opened.includes(s.parentSessionId))
      );
      const delegateSessions = made.filter((s) => !opened.includes(s.id));
      // How many delegate sessions there should be is the other legs' to
      // grade; this leg grades the org of the ones there are.
      const missing = opened.filter((id) => !made.some((s) => s.id === id));
      const off = made.filter((s) => s.orgId !== ORG);
      for (const id of missing) fail("org", `the store holds no session ${id}`);
      for (const s of off) fail("org", `${s.flowId ?? s.flowKind} session ${s.id} carries org ${String(s.orgId)} (want ${ORG})`);
      if (missing.length === 0 && off.length === 0) {
        evidence.push(`both conversations and their ${delegateSessions.length} delegate session(s) carry ${ORG}`);
      }
    }
  } finally {
    await app.state.dispose();
  }
}

/** The live leg: real models, the POC's posts. */
async function liveLeg(fail: (leg: string, line: string) => void, evidence: string[]): Promise<void> {
  const apiKey = process.env.AI_GATEWAY_API_KEY;
  if (!apiKey) {
    fail("live", "GOAL_LIVE=1 needs AI_GATEWAY_API_KEY");
    return;
  }
  // A container's FSDEV_DEFAULT_MODEL / FSDEV_INTENT_* would swap the answers' model under the resolver.
  stripIntentOverrides();
  // `goals/` cannot resolve the gateway package; kitchen-sink's node_modules can.
  const ksRequire = createRequire(new URL("../../../apps/kitchen-sink/package.json", import.meta.url));
  const { createGateway } = (await import(ksRequire.resolve("@ai-sdk/gateway"))) as {
    createGateway: (options: { apiKey: string }) => unknown;
  };
  const answerModel = gatewayModel();
  const modelResolver: ModelResolver = createModelResolver({
    gateways: { vercel: createGateway({ apiKey }) as never },
    defaultModel: answerModel,
    intents: { chat: [answerModel] }
  });

  const { help, delegates, fallback } = await coordinatorsOf(TREE);
  const [devices, accounts, framework] = delegates.filter((m) => m !== fallback);

  const { startRoutedHost, OWNER } = await import("./host.mts");
  const app = await startRoutedHost(TREE, { live: { modelResolver } });
  const io = reader(app, OWNER);
  const posts: Array<{ body: string; want?: string }> = [
    { body: "Hi, my laptop won't join the office wifi since this morning.", want: devices },
    { body: "It sees it. It fails right after the password.", want: devices },
    { body: "My phone stopped charging, and it's a brand new cable.", want: devices },
    { body: "Where can I buy it?" },
    { body: "Different thing: I was charged twice for my subscription this month.", want: accounts },
    { body: "How do I make a generator return structured output in flow-state-dev?", want: framework },
    { body: "Who do I ask about getting a parking pass?", want: fallback }
  ];
  try {
    const conversation = await io.open(help.id);
    for (const { body, want } of posts) {
      const before = (await io.linesOf(conversation)).length;
      await io.post(conversation, body);
      await quiet(app, 120_000);
      const after = (await io.linesOf(conversation)).slice(before + 1);
      const who: string[] = [];
      for (const seat of delegates) {
        const turns = (await io.conversationsOf(seat, conversation)).flat().filter((m) => m.role === "user");
        if (turns.some((m) => m.text.endsWith(`: ${body}`))) who.push(seat);
      }
      const answers = after.filter((l) => l.author !== undefined);
      const line = `"${body}" → [${who.join(", ")}] · ${answers.length} line(s): ${answers.map((a) => `${a.author}: ${a.text}`).join(" | ")}`;
      evidence.push(line);
      console.log(`  live  ${line}`);
      if (who.length !== 1) fail("live", `"${body}" was heard by [${who.join(", ")}] (want one delegate)`);
      else if (want !== undefined && who[0] !== want) fail("live", `"${body}" went to ${who[0]} (want ${want})`);
      if (answers.length !== 1 || answers[0]!.author !== who[0]) fail("live", `"${body}" got ${answers.length} answer line(s) (want one, by ${who[0] ?? "its delegate"})`);
    }
  } finally {
    await app.state.dispose();
  }
}

await runGoal(async (failures) => {
  const evidence: string[] = [];
  const fail = (leg: string, line: string) => failures.push(`[${leg}] ${line}`);

  // ---- import: the flow is there to register -------------------------------
  const workforce = (await import("@flow-state-dev/workforce")) as Record<string, unknown>;
  if (typeof workforce.defineCoordinatorFlow !== "function") {
    fail("import", "@flow-state-dev/workforce exports no defineCoordinatorFlow");
    return { failures, evidence: "" };
  }
  evidence.push("defineCoordinatorFlow resolves from @flow-state-dev/workforce");

  // ---- source: what the host writes ----------------------------------------
  const builds = /\b(dispatcher|keyedRouter|router)\s*\(/;
  const host = readFileSync(HOST_SOURCE, "utf8");
  const imports = [...host.matchAll(/^import[^;]*?from\s+"([^"]+)"/gms)].map((m) => m[1]!);
  const foreign = imports.filter((spec) => !spec.startsWith("@flow-state-dev/"));
  if (foreign.length > 0) fail("source", `host.mts imports from outside @flow-state-dev/*: ${foreign.join(", ")}`);
  if (builds.test(host)) fail("source", `host.mts builds its own ${builds.exec(host)![1]}`);
  if (!/defineCoordinatorFlow\s*\(/.test(host)) fail("source", "host.mts never registers defineCoordinatorFlow");
  const routed = (await readTree(TREE)).workers.filter((w) => w.declared.flow === "coordinator" && w.declared.routing === "best-fit");
  if (routed.length !== 1) fail("source", `the tree declares routing: best-fit on ${routed.length} coordinators (want 1)`);
  if (!failures.some((f) => f.startsWith("[source]"))) {
    evidence.push(`host.mts imports only ${[...new Set(imports)].join(", ")}, registers defineCoordinatorFlow, and builds no dispatcher or router`);
  }

  await scriptedLegs(fail, evidence);
  if (LIVE) await liveLeg(fail, evidence);

  // A control must redden each leg it names, and only those.
  if (CONTROL !== "") {
    const want = EXPECTED[CONTROL]!;
    const legs = new Set(failures.map((f) => /^\[([^\]]+)\]/.exec(f)?.[1] ?? ""));
    for (const leg of want) {
      if (!legs.has(leg)) failures.push(`[control] GOAL_CONTROL=${CONTROL} left the ${leg} leg green, so that leg cannot fail`);
    }
    for (const leg of legs) {
      if (!want.includes(leg) && leg !== "control") failures.push(`[control] GOAL_CONTROL=${CONTROL} also reddened the ${leg} leg`);
    }
  }
  return { failures, evidence: evidence.join("; ") };
});

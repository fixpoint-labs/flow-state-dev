/**
 * model-failures › it a mid-answer error recovers with one answer (FIX-3375).
 *
 * Real AI SDK (`@ai-sdk/openai`'s chat model through `createAiSdkModelResolver`)
 * against a local server that speaks OpenAI's streaming format and sends its
 * errors the way a provider does: an SSE error event after part of the answer.
 * Every leg runs its turn twice, at once:
 *
 * - **host**: an in-process host driven through `@flow-state-dev/client`. The
 *   live view is a client request store fed from the inline SSE response and
 *   flushed once a frame (16ms), each frame recorded. The stored view is the
 *   request's items read back through `sessions.requests`. A second turn in
 *   the same session is the **next** reading: its request body, as the server
 *   got it.
 * - **cli**: a real `fsdev run --capture`; its lines are joined the way a
 *   reader joins them (`content_delta` appends, `content_added` starts the
 *   part over).
 *
 * Run: pnpm --dir goals exec tsx model-failures/a-mid-answer-error-recovers-with-one-answer/run.mts
 * Control: GOAL_CONTROL=no-withdraw (the generator never sees `step_reset`).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bindStoreToCallbacks, createRequestStreamStore, createSSEClientFromResponse } from "@flow-state-dev/client";
import { KITCHEN_SINK, actingAs, messageText, stopProcessGroup, type CapturedItem } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { modelServer, type Script } from "../servers.mts";

const CONFIG = here(import.meta.url, "app", "fsdev.config.mts");
const USER = "goal-user";
const nonce = randomUUID().slice(0, 8);
const HALF = `half-${nonce}`;
const ANSWER = `answer-${nonce}`;
const STEP1 = `Step one-${nonce} done.`;
const BACKUP = `backup-${nonce}`;
const URL1 = `https://first.example/${nonce}`;
const URL2 = `https://second.example/${nonce}`;

const half = (say: Parameters<Script>[1], n: number) => say.text("I was ", "saying ", `${HALF}-${n} `);
const answer = async (say: Parameters<Script>[1], word = ANSWER) => {
  await say.text("The final ", "answer ", "is ", `${word}.`);
  say.finish("stop");
};
const ok = (say: Parameters<Script>[1]) => say.text("ok.").then(() => say.finish("stop"));

/** What each model does, call by call. */
const scripts: Record<string, Script> = {
  async retry(n, say) {
    if (n === 1) return half(say, n).then(() => say.error("overloaded"));
    return n === 2 ? answer(say) : ok(say);
  },
  async multistep(n, say) {
    if (n === 1) {
      await say.text(STEP1);
      await say.toolCall("call_1", "lookup", '{"q":"word"}');
      return say.finish("tool_calls");
    }
    if (n === 2) return half(say, n).then(() => say.error("overloaded"));
    return n === 3 ? answer(say) : ok(say);
  },
  async twice(n, say) {
    await half(say, n);
    // The second call holds its half answer a moment, so the stored view can be read mid-stream.
    if (n === 2) await say.wait(1500);
    say.error("overloaded");
  },
  async fatal(n, say) {
    await half(say, n);
    say.error("invalid");
  },
  async failing(n, say) {
    await half(say, n);
    say.error("overloaded");
  },
  async answering(_n, say) {
    return answer(say, BACKUP);
  },
  async limited(_n, say) {
    say.status(429);
  },
  async answering429(_n, say) {
    return answer(say, BACKUP);
  },
  async toolstarted(n, say) {
    if (n === 1) return say.toolCall("call_1", "lookup", '{"q":"word"}', { partial: true }).then(() => say.error("overloaded"));
    if (n === 2) return say.toolCall("call_1", "lookup", '{"q":"word"}').then(() => say.finish("tool_calls"));
    return n === 3 ? answer(say) : ok(say);
  },
  // The Responses API format, with a search the provider runs: the AI SDK runs
  // a tool with an `execute` only once the model's stream ends without error,
  // so a provider-run tool is the one that can run inside a failing attempt.
  async raninside(n, say) {
    const search = { type: "web_search_call", id: `ws_${n}` };
    say.raw({ type: "response.created", sequence_number: 0, response: { id: `resp_${n}`, created_at: 0, model: "raninside" } });
    say.raw({ type: "response.output_item.added", sequence_number: 1, output_index: 0, item: { ...search, status: "in_progress" } });
    say.raw({ type: "response.output_item.done", sequence_number: 2, output_index: 0, item: { ...search, status: "completed", action: { type: "search", query: "goal" } } });
    await say.wait(200);
    say.raw({ type: "error", sequence_number: 3, code: "overloaded", message: "server overloaded", param: null });
    say.end();
  },
  async sources(n, say) {
    if (n === 1) {
      await say.citation(URL1, "first");
      return half(say, n).then(() => say.error("overloaded"));
    }
    await say.citation(URL2, "second");
    return answer(say);
  },
};

/** The model ids a leg calls, without the reading. */
const MODELS: Record<string, string[]> = {
  retry: ["retry"],
  "multi-step": ["multistep"],
  twice: ["twice"],
  fatal: ["fatal"],
  fallback: ["failing", "answering"],
  "fallback-429": ["limited", "answering429"],
  "tool-started": ["toolstarted"],
  "ran-inside": ["raninside"],
  sources: ["sources"],
};
/** Legs whose turn completes, so a next turn can read its history. */
const WITH_NEXT = new Set(["retry", "multi-step", "tool-started"]);

interface HostTurn {
  status: string;
  /** The assistant message's text at each frame. */
  frames: string[];
  /** Everything the client store held at the end, serialized. */
  liveAll: string;
  stored: CapturedItem[];
  storedAll: string;
  error?: string;
  /** `twice`: the stored assistant text read while the second call's half answer streamed. */
  midStream?: string;
  /** The next turn's request body, as the server got it. */
  next?: Record<string, unknown>;
}
interface CliTurn {
  success: boolean | undefined;
  /** The assistant message's text, joined from the lines. */
  ndjson: string;
  error?: string;
  killed: boolean;
}

const assistant = (items: readonly CapturedItem[]) =>
  items.filter((i) => i.type === "message" && i.role === "assistant").map(messageText).join("\n");
const errorOf = (items: readonly CapturedItem[]) => items.find((i) => i.type === "error") as { message?: string } | undefined;

/** One turn on the in-process host, read live and back. */
async function hostTurn(http: ReturnType<typeof actingAs>, server: { bodies: Map<string, unknown[]> }, leg: string): Promise<HostTurn> {
  const flow = http.client.flow("answers");
  const sessionId = (await flow.createSession({ state: {} })).id;
  const response = (await flow.send(leg as never, { message: `Leg ${leg}: say something.` } as never, { sessionId, stream: true } as never)) as unknown as Response;
  const store = createRequestStreamStore();
  const frames: string[] = [];
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  let midStream: Promise<string> | undefined;
  const flush = () => {
    scheduled = undefined;
    store.flushDeltas();
    const text = assistant(store.getSorted() as CapturedItem[]);
    if (frames.at(-1) !== text) frames.push(text);
    if (leg === "twice" && midStream === undefined && text.includes(`${HALF}-2`)) midStream = readMidStream();
  };
  // Read the stored items while the request runs, until they show the second half answer.
  const readMidStream = async (): Promise<string> => {
    let text = "";
    for (let i = 0; i < 40 && !text.includes(`${HALF}-2`); i += 1) {
      const listed = await http.client.sessions.requests(sessionId, { includeItems: true, limit: 10 });
      text = assistant(((listed[0] as unknown as { items?: CapturedItem[] })?.items ?? []));
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return text;
  };
  await new Promise<void>((resolve) => {
    createSSEClientFromResponse({
      response,
      ...bindStoreToCallbacks(store, { onChange: () => (scheduled ??= setTimeout(flush, 16)) }),
      onClose: () => resolve(),
      onError: () => resolve(),
    } as never);
  });
  if (scheduled !== undefined) clearTimeout(scheduled);
  flush();
  const listed = await http.client.sessions.requests(sessionId, { includeItems: true, limit: 10 });
  const request = listed[0] as unknown as { items?: CapturedItem[] };
  const stored = request?.items ?? [];
  const turn: HostTurn = {
    status: store.status,
    frames,
    liveAll: JSON.stringify(store.getSorted()),
    stored,
    storedAll: JSON.stringify(stored),
    error: errorOf(stored)?.message,
    ...(midStream === undefined ? {} : { midStream: await midStream }),
  };
  if (WITH_NEXT.has(leg) && store.status === "completed") {
    const id = `${MODELS[leg]![0]}.host`;
    const before = server.bodies.get(id)?.length ?? 0;
    const sent = await flow.send(leg as never, { message: "And then?" } as never, { sessionId } as never);
    await (sent as { wait(o: object): Promise<unknown> }).wait({ pollMs: 20, timeoutMs: 30_000 });
    turn.next = server.bodies.get(id)?.[before] as Record<string, unknown> | undefined;
  }
  return turn;
}

/** One `fsdev run` of the leg, its lines joined as a reader joins them. */
function cliTurn(scratch: string, env: Record<string, string>, leg: string): Promise<CliTurn> {
  const input = join(scratch, `${leg}-input.json`);
  const capture = join(scratch, `${leg}-capture.json`);
  writeFileSync(input, JSON.stringify({ message: `Leg ${leg}: say something.` }));
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FSDEV_")) childEnv[k] = v;
  const child = spawn(
    "pnpm",
    ["fsdev", "run", "answers", leg, "--input-file", input, "--capture", capture, "--quiet", "--config", CONFIG],
    { cwd: KITCHEN_SINK, env: { ...childEnv, ...env }, stdio: "ignore", detached: true }
  );
  return new Promise((resolve) => {
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      stopProcessGroup(child, "SIGKILL");
    }, 120_000);
    child.on("exit", () => {
      clearTimeout(timer);
      if (killed || !existsSync(capture)) return resolve({ success: undefined, ndjson: "", killed });
      const raw = JSON.parse(readFileSync(capture, "utf8")) as { events: any[]; result?: { success?: boolean } };
      const parts = new Map<string, string>();
      const assistants = new Set<string>();
      let error: string | undefined;
      for (const line of raw.events) {
        if (line.item?.type === "message" && line.item.role === "assistant") assistants.add(line.item.id);
        if (line.item?.type === "error") error = line.item.message;
        if (line.type === "content_added" && line.content?.type === "output_text") parts.set(`${line.itemId}:${line.contentIndex}`, line.content.text ?? "");
        if (line.type === "content_delta") {
          const key = [...parts.keys()].filter((k) => k.startsWith(`${line.itemId}:`)).at(-1) ?? `${line.itemId}:0`;
          parts.set(key, (parts.get(key) ?? "") + line.delta);
        }
      }
      const ndjson = [...parts].filter(([k]) => assistants.has(k.split(":")[0]!)).map(([, v]) => v).join("\n");
      resolve({ success: raw.result?.success, ndjson, error, killed });
    });
  });
}

/** Messages of a request body, as text, for the next reading. */
const historyText = (body: Record<string, unknown> | undefined) => JSON.stringify(body?.messages ?? "");

await goal("model-failures › it a mid-answer error recovers with one answer", { model: "n/a", issue: "FIX-3375" })
  .control("no-withdraw", {
    mustFail: ["retry:stored", "retry:live", "retry:ndjson", "fallback:stored", "fallback:live", "fallback:ndjson"],
    // The next turn's history is read from the stored message, so it carries the half answer too.
    alsoRed: ["retry:next"],
    legs: ["retry", "fallback"],
  })
  .setup(async ({ scratch, defer, control, say }) => {
    const server = await modelServer(scripts);
    defer(() => server.close());
    process.env.MODEL_URL = server.url;
    process.env.GOAL_CONTROL = control;
    const { buildHost, toolRuns } = await import("./app/host.mts");
    const state = buildHost("host", {
      resolvePrincipal: (context: any) => {
        const user = context.request?.headers.get("x-user");
        return typeof user === "string" ? { userId: user, orgId: "goal-org" } : null;
      },
    });
    const http = actingAs(state as never, USER);
    const env = { MODEL_URL: server.url, GOAL_CONTROL: control };
    const legs = Object.keys(MODELS).filter((id) => control === "" || ["retry", "fallback"].includes(id));
    say(`running ${legs.length} legs, each in-process and through fsdev run, at once`);
    const runs = new Map(legs.map((id) => [id, Promise.all([hostTurn(http, server, id), cliTurn(scratch, env, id)])]));
    return { server, toolRuns, run: (id: string) => runs.get(id)! };
  })
  .leg("retry", "a retryable error mid-answer starts the step again, and every reading holds the second answer only", async ({ run, check, equal, evidence }) => {
    const [host, cli] = await run("retry");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const want = `The final answer is ${ANSWER}.`;
    equal("stored", assistant(host.stored), want, "the stored assistant text");
    const mixed = host.frames.filter((f) => f.includes(HALF) && f.includes(ANSWER));
    check("live", host.frames.at(-1) === want && mixed.length === 0, `last frame "${host.frames.at(-1)}"; ${mixed.length} frames hold both answers`);
    check("streamed", host.frames.some((f) => f.includes("The final") && !f.includes(ANSWER)), `the answer arrived in one frame: ${JSON.stringify(host.frames)}`);
    equal("ndjson", cli.ndjson, want, "fsdev run's joined text");
    const next = historyText(host.next);
    check("next", next.includes(ANSWER) && !next.includes(HALF), `next turn's history: ${next}`);
    evidence(`${host.frames.length} live frames, none mixed; stored, ndjson and the next turn hold "${want}"`);
  })
  .leg("multi-step", "only the failing step's half answer goes; the earlier step and its tool result stay", async ({ run, toolRuns, check, evidence }) => {
    const [host, cli] = await run("multi-step");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const text = assistant(host.stored);
    check("stored", text.includes(STEP1) && text.includes(ANSWER) && !text.includes(HALF), `stored "${text}"`);
    check("ndjson", cli.ndjson.includes(STEP1) && cli.ndjson.includes(ANSWER) && !cli.ndjson.includes(HALF), `ndjson "${cli.ndjson}"`);
    check("tool-once", toolRuns.get("lookup.multi-step.host") === 1, `lookup ran ${toolRuns.get("lookup.multi-step.host")} times`);
    const next = historyText(host.next);
    check("next", next.includes(STEP1) && next.includes("found word") && next.includes(ANSWER) && !next.includes(HALF), `next turn's history: ${next}`);
    evidence(`step one and its tool result kept; only step two's half answer gone`);
  })
  .leg("twice", "the same error twice fails the turn with the error named and the second half answer kept", async ({ run, server, check, includes, evidence }) => {
    const [host, cli] = await run("twice");
    check("failed", host.status === "failed" && cli.success === false, `host ${host.status}, cli success ${cli.success}`);
    includes("named", host.error, "server overloaded", "the stored error item");
    const text = assistant(host.stored);
    check("stored", text.includes(`${HALF}-2`) && !text.includes(`${HALF}-1`), `stored "${text}"`);
    const mid = host.midStream ?? "";
    check("stored-mid-stream", mid.includes(`${HALF}-2`) && !mid.includes(`${HALF}-1`), `stored mid-stream "${mid}"`);
    check("calls", server.calls.get("twice.host") === 2, `the server saw ${server.calls.get("twice.host")} calls`);
    evidence(`failed with "${host.error}", holding the second half answer only`);
  })
  .leg("fatal", "an error the provider marks not retryable fails the turn at once, half answer kept", async ({ run, server, check, includes, evidence }) => {
    const [host, cli] = await run("fatal");
    check("failed", host.status === "failed" && cli.success === false, `host ${host.status}, cli success ${cli.success}`);
    includes("named", host.error, "invalid request", "the stored error item");
    includes("kept", assistant(host.stored), `${HALF}-1`, "the stored assistant text");
    check("one-call", server.calls.get("fatal.host") === 1 && server.calls.get("fatal.cli") === 1, `calls: host ${server.calls.get("fatal.host")}, cli ${server.calls.get("fatal.cli")}`);
    evidence(`failed with "${host.error}" after one call`);
  })
  .leg("fallback", "a fallback list that moves on mid-answer shows the next model's answer only", async ({ run, check, equal, evidence }) => {
    const [host, cli] = await run("fallback");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const want = `The final answer is ${BACKUP}.`;
    equal("stored", assistant(host.stored), want, "the stored assistant text");
    const mixed = host.frames.filter((f) => f.includes(HALF) && f.includes(BACKUP));
    check("live", host.frames.at(-1) === want && mixed.length === 0, `last frame "${host.frames.at(-1)}"; ${mixed.length} frames hold both answers`);
    equal("ndjson", cli.ndjson, want, "fsdev run's joined text");
    evidence(`stored, live and ndjson hold the second model's "${want}" only`);
  })
  .leg("fallback-429", "a fallback list skips a model that answers 429 before any output", async ({ run, check, equal, evidence }) => {
    const [host, cli] = await run("fallback-429");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    equal("stored", assistant(host.stored), `The final answer is ${BACKUP}.`, "the stored assistant text");
    evidence(`answered from the second model`);
  })
  .leg("tool-started", "an attempt that had only started a tool call is retried; the tool runs once", async ({ run, toolRuns, check, evidence }) => {
    const [host, cli] = await run("tool-started");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    check("tool-once", toolRuns.get("lookup.tool-started.host") === 1, `lookup ran ${toolRuns.get("lookup.tool-started.host")} times`);
    const body = host.next as { messages?: Array<{ role: string; tool_calls?: unknown[] }> } | undefined;
    const calls = (body?.messages ?? []).flatMap((m) => m.tool_calls ?? []).length;
    const results = (body?.messages ?? []).filter((m) => m.role === "tool").length;
    check("next", calls === 1 && results === 1, `next turn's history has ${calls} tool calls and ${results} results`);
    evidence(`completed; next turn carries one tool call and one result`);
  })
  .leg("ran-inside", "once a tool ran inside the attempt, the step is not started again", async ({ run, server, check, includes, evidence }) => {
    const [host, cli] = await run("ran-inside");
    check("failed", host.status === "failed" && cli.success === false, `host ${host.status}, cli success ${cli.success}`);
    includes("named", host.error, "server overloaded", "the stored error item");
    const calls = [server.calls.get("raninside.host"), server.calls.get("raninside.cli")];
    check("ran-once", calls[0] === 1 && calls[1] === 1, `the provider ran its search over ${calls.join(" and ")} calls`);
    evidence(`failed with "${host.error}"; the provider's search ran once`);
  })
  .leg("sources", "the failed attempt's citation never shows; the retry's does", async ({ run, check, evidence }) => {
    const [host, cli] = await run("sources");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    check("stored", host.storedAll.includes(URL2) && !host.storedAll.includes(URL1), `stored first ${host.storedAll.includes(URL1)}, second ${host.storedAll.includes(URL2)}`);
    check("live", host.liveAll.includes(URL2) && !host.liveAll.includes(URL1), `live first ${host.liveAll.includes(URL1)}, second ${host.liveAll.includes(URL2)}`);
    evidence(`only the retry's citation in stored and live`);
  })
  .run();

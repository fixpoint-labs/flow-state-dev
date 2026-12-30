/**
 * model-failures › it a fallback list retries each model as set (FIX-3379).
 *
 * Real AI SDK (`@ai-sdk/openai` through `createModelResolver` intents) against
 * the local server that speaks OpenAI's streaming format (`../servers.mts`).
 * The first model of each intent fails the way a provider does: an HTTP 503 or
 * 429, or an SSE error event after half a sentence. The count is the server's
 * own call log, per model id, at `maxAttemptsPerModel` 1 and 3: one
 * in-process host per setting, driven through `@flow-state-dev/client`. The
 * `stream-mid` leg also runs through a real `fsdev run` per setting, and reads
 * the client's live view frame by frame.
 *
 * Run: pnpm --dir goals exec tsx model-failures/a-fallback-list-retries-each-model-as-set/run.mts
 * Control: GOAL_CONTROL=nested-retries (the list's models never see its call mark).
 */
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bindStoreToCallbacks, createRequestStreamStore, createSSEClientFromResponse } from "@flow-state-dev/client";
import { KITCHEN_SINK, actingAs, messageText, stopProcessGroup, type CapturedItem } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { modelServer, type Script } from "../servers.mts";
import type { Action } from "./app/host.mts";

const CONFIG = here(import.meta.url, "app", "fsdev.config.mts");
const USER = "goal-user";
const SETTINGS = [1, 3] as const;
const nonce = randomUUID().slice(0, 8);
const HALF = `half-${nonce}`;
const ANSWER = `answer-${nonce}`;
const BACKUP = `backup-${nonce}`;
const RETRY_AFTER_MS = 600;

type Say = Parameters<Script>[1];
const half = (say: Say, n: number) => say.text("I was ", "saying ", `${HALF}-${n} `);
const answer = async (say: Say, word: string) => {
  await say.text("The final ", "answer ", "is ", `${word}.`);
  say.finish("stop");
};

/** What each model does, call by call. */
const scripts: Record<string, Script> = {
  async fail503(_n, say) {
    say.status(503, {});
  },
  async failmid(n, say) {
    await half(say, n);
    say.error("overloaded");
  },
  async once(n, say) {
    if (n === 1) return half(say, n).then(() => say.error("overloaded"));
    return answer(say, ANSWER);
  },
  async limited(n, say) {
    if (n === 1) return say.status(429, { "retry-after-ms": String(RETRY_AFTER_MS) });
    return answer(say, ANSWER);
  },
  // The Responses API format, with a search the provider runs, then an error.
  async raninside(n, say) {
    const search = { type: "web_search_call", id: `ws_${n}` };
    say.raw({ type: "response.created", sequence_number: 0, response: { id: `resp_${n}`, created_at: 0, model: "raninside" } });
    say.raw({ type: "response.output_item.added", sequence_number: 1, output_index: 0, item: { ...search, status: "in_progress" } });
    say.raw({ type: "response.output_item.done", sequence_number: 2, output_index: 0, item: { ...search, status: "completed", action: { type: "search", query: "goal" } } });
    await say.wait(200);
    say.raw({ type: "error", sequence_number: 3, code: "overloaded", message: "server overloaded", param: null });
    say.end();
  },
  async backup(_n, say) {
    return answer(say, BACKUP);
  },
};

interface Turn {
  status: string;
  /** The assistant message's text at each frame of the live view. */
  frames: string[];
  /** The stored assistant text. */
  stored: string;
  /** The action's stored output (an unstreamed generator's answer). */
  output: unknown;
  error?: string;
}
interface CliTurn {
  success: boolean | undefined;
  ndjson: string;
}

const assistant = (items: readonly CapturedItem[]) =>
  items.filter((i) => i.type === "message" && i.role === "assistant").map(messageText).join("\n");

/** One turn on an in-process host: the live view frame by frame, then what was stored. */
async function hostTurn(http: ReturnType<typeof actingAs>, action: Action): Promise<Turn> {
  const flow = http.client.flow("retries");
  const sessionId = (await flow.createSession({ state: {} })).id;
  const response = (await flow.send(action as never, { message: `Leg ${action}: say something.` } as never, { sessionId, stream: true } as never)) as unknown as Response;
  const store = createRequestStreamStore();
  const frames: string[] = [];
  let scheduled: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    scheduled = undefined;
    store.flushDeltas();
    const text = assistant(store.getSorted() as CapturedItem[]);
    if (frames.at(-1) !== text) frames.push(text);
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
  const listed = await http.client.sessions.requests(sessionId, { includeItems: true, includeResultOutput: true, limit: 10 });
  const request = listed[0] as unknown as { items?: CapturedItem[]; result?: { output?: unknown } };
  const items = request?.items ?? [];
  return {
    status: store.status,
    frames,
    stored: assistant(items),
    output: request?.result?.output,
    error: (items.find((i) => i.type === "error") as { message?: string } | undefined)?.message,
  };
}

/** One `fsdev run` of the action at `setting`, its lines joined as a reader joins them. */
function cliTurn(scratch: string, env: Record<string, string>, action: Action, setting: number): Promise<CliTurn> {
  const input = join(scratch, `${action}-s${setting}-input.json`);
  const capture = join(scratch, `${action}-s${setting}-capture.json`);
  writeFileSync(input, JSON.stringify({ message: `Leg ${action}: say something.` }));
  const childEnv: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FSDEV_")) childEnv[k] = v;
  const child = spawn(
    "pnpm",
    ["fsdev", "run", "retries", action, "--input-file", input, "--capture", capture, "--quiet", "--config", CONFIG],
    { cwd: KITCHEN_SINK, env: { ...childEnv, ...env, GOAL_SETTING: String(setting) }, stdio: "ignore", detached: true }
  );
  return new Promise((resolve) => {
    let killed = false;
    const timer = setTimeout(() => {
      killed = true;
      stopProcessGroup(child, "SIGKILL");
    }, 120_000);
    child.on("exit", () => {
      clearTimeout(timer);
      if (killed || !existsSync(capture)) return resolve({ success: undefined, ndjson: "" });
      const raw = JSON.parse(readFileSync(capture, "utf8")) as { events: any[]; result?: { success?: boolean } };
      const parts = new Map<string, string>();
      const assistants = new Set<string>();
      for (const line of raw.events) {
        if (line.item?.type === "message" && line.item.role === "assistant") assistants.add(line.item.id);
        if (line.type === "content_added" && line.content?.type === "output_text") parts.set(`${line.itemId}:${line.contentIndex}`, line.content.text ?? "");
        if (line.type === "content_delta") {
          const key = [...parts.keys()].filter((k) => k.startsWith(`${line.itemId}:`)).at(-1) ?? `${line.itemId}:0`;
          parts.set(key, (parts.get(key) ?? "") + line.delta);
        }
      }
      const ndjson = [...parts].filter(([k]) => assistants.has(k.split(":")[0]!)).map(([, v]) => v).join("\n");
      resolve({ success: raw.result?.success, ndjson });
    });
  });
}

const CONTROL_LEGS = ["generate-503", "stream-503", "stream-mid"];
/** The legs that run at each setting; the rest run at 3. */
const BOTH = new Set<string>(CONTROL_LEGS);

await goal("model-failures › it a fallback list retries each model as set", { model: "n/a", issue: "FIX-3379" })
  .control("nested-retries", {
    mustFail: CONTROL_LEGS.flatMap((leg) => SETTINGS.map((s) => `${leg}:s${s}-calls`)),
    legs: CONTROL_LEGS,
  })
  .setup(async ({ scratch, defer, control, say }) => {
    const server = await modelServer(scripts);
    defer(() => server.close());
    process.env.MODEL_URL = server.url;
    process.env.GOAL_CONTROL = control;
    const { buildHost, failingId, backupId } = await import("./app/host.mts");
    const resolvePrincipal = (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: "goal-org" } : null;
    };
    const hosts = new Map(SETTINGS.map((s) => [s, actingAs(buildHost("host", s, { resolvePrincipal }) as never, USER)]));
    const env = { MODEL_URL: server.url, GOAL_CONTROL: control };
    const legs: Action[] = ["generate-503", "stream-503", "stream-mid", "recovers", "retry-after-generate", "retry-after-stream", "nested-generate", "nested-stream", "ran-inside"];
    const running = legs.filter((leg) => control === "" || CONTROL_LEGS.includes(leg));
    const runs = new Map<string, Promise<Turn>>();
    const clis = new Map<number, Promise<CliTurn>>();
    for (const leg of running) {
      for (const s of BOTH.has(leg) ? SETTINGS : ([3] as const)) runs.set(`${leg}.s${s}`, hostTurn(hosts.get(s)!, leg));
    }
    if (running.includes("stream-mid")) for (const s of SETTINGS) clis.set(s, cliTurn(scratch, env, "stream-mid", s));
    say(`running ${runs.size} host turns and ${clis.size} fsdev runs, at once`);
    const calls = (id: string) => server.calls.get(id) ?? 0;
    return {
      server,
      turn: (leg: Action, s: number) => runs.get(`${leg}.s${s}`)!,
      cli: (s: number) => clis.get(s)!,
      failing: (leg: Action, s: number, reading = "host") => calls(failingId(leg, s, reading)),
      backup: (leg: Action, s: number, reading = "host") => calls(backupId(leg, s, reading)),
      times: (leg: Action, s: number) => server.times.get(failingId(leg, s, "host")) ?? [],
    };
  })
  .leg("generate-503", "an unstreamed generator's failing model gets the set number of calls, then the next model answers", async ({ turn, failing, check, evidence }) => {
    const seen: string[] = [];
    for (const s of SETTINGS) {
      const t = await turn("generate-503", s);
      check(`s${s}-calls`, failing("generate-503", s) === s, `setting ${s}: the failing server saw ${failing("generate-503", s)} calls`);
      check(`s${s}-answered`, t.status === "completed" && String(t.output).includes(BACKUP), `setting ${s}: ${t.status}, output ${JSON.stringify(t.output)}`);
      seen.push(`${s}→${failing("generate-503", s)}`);
    }
    evidence(`calls per setting ${seen.join(", ")}; the second model answered`);
  })
  .leg("stream-503", "a streamed generator's failing model gets the set number of calls before output, then the next model answers", async ({ turn, failing, check, evidence }) => {
    const seen: string[] = [];
    for (const s of SETTINGS) {
      const t = await turn("stream-503", s);
      check(`s${s}-calls`, failing("stream-503", s) === s, `setting ${s}: the failing server saw ${failing("stream-503", s)} calls`);
      check(`s${s}-answered`, t.status === "completed" && t.stored === `The final answer is ${BACKUP}.`, `setting ${s}: ${t.status}, stored "${t.stored}"`);
      seen.push(`${s}→${failing("stream-503", s)}`);
    }
    evidence(`calls per setting ${seen.join(", ")}; the second model answered`);
  })
  .leg("stream-mid", "a model that fails mid-answer gets the set number of calls, and every reading holds the next model's answer only", async ({ turn, cli, failing, check, equal, evidence }) => {
    const want = `The final answer is ${BACKUP}.`;
    const seen: string[] = [];
    for (const s of SETTINGS) {
      const [t, c] = await Promise.all([turn("stream-mid", s), cli(s)]);
      check(`s${s}-calls`, failing("stream-mid", s) === s && failing("stream-mid", s, "cli") === s, `setting ${s}: host ${failing("stream-mid", s)} calls, cli ${failing("stream-mid", s, "cli")}`);
      check(`s${s}-completed`, t.status === "completed" && c.success === true, `setting ${s}: host ${t.status}, cli success ${c.success}`);
      equal(`s${s}-stored`, t.stored, want, `setting ${s}: the stored assistant text`);
      const mixed = t.frames.filter((f) => f.includes(HALF) && f.includes(BACKUP));
      const halves = t.frames.filter((f) => (f.match(new RegExp(HALF, "g")) ?? []).length > 1);
      check(`s${s}-live`, t.frames.at(-1) === want && mixed.length === 0 && halves.length === 0, `setting ${s}: last frame "${t.frames.at(-1)}"; ${mixed.length} frames hold a half and the answer, ${halves.length} hold two halves`);
      equal(`s${s}-ndjson`, c.ndjson, want, `setting ${s}: fsdev run's joined text`);
      seen.push(`${s}→${failing("stream-mid", s)} over ${t.frames.length} frames`);
    }
    evidence(`calls per setting ${seen.join(", ")}; stored, live and ndjson hold "${want}" only`);
  })
  .leg("recovers", "a model that fails mid-answer once is asked again and answers; the next model is not called", async ({ turn, failing, backup, check, equal, evidence }) => {
    const t = await turn("recovers", 3);
    check("calls", failing("recovers", 3) === 2, `the first server saw ${failing("recovers", 3)} calls`);
    check("not-moved", backup("recovers", 3) === 0, `the second server saw ${backup("recovers", 3)} calls`);
    equal("stored", t.stored, `The final answer is ${ANSWER}.`, "the stored assistant text");
    const mixed = t.frames.filter((f) => f.includes(HALF) && f.includes(ANSWER));
    check("live", mixed.length === 0, `${mixed.length} frames hold the half and the answer`);
    evidence(`two calls to the first model, none to the second, one answer`);
  })
  .leg("retry-after", "a 429 that names a wait is asked again no sooner than that wait, on generate and on a stream", async ({ turn, times, check, evidence }) => {
    const gaps: string[] = [];
    for (const leg of ["retry-after-generate", "retry-after-stream"] as const) {
      const t = await turn(leg, 3);
      const [first, second] = times(leg, 3);
      const gap = first !== undefined && second !== undefined ? second - first : -1;
      check(`${leg === "retry-after-generate" ? "generate" : "stream"}-gap`, gap >= RETRY_AFTER_MS, `${leg}: ${times(leg, 3).length} calls, the second ${gap} ms after the first`);
      check(`${leg === "retry-after-generate" ? "generate" : "stream"}-answered`, t.status === "completed", `${leg}: ${t.status}`);
      gaps.push(`${leg} ${gap} ms`);
    }
    evidence(gaps.join(", "));
  })
  .leg("nested", "an intent list inside a model array owns the count: the set number of calls, not times the array's", async ({ turn, failing, check, evidence }) => {
    const seen: string[] = [];
    for (const leg of ["nested-generate", "nested-stream"] as const) {
      const t = await turn(leg, 3);
      const tag = leg === "nested-generate" ? "generate" : "stream";
      check(`${tag}-calls`, failing(leg, 3) === 3, `${leg}: the failing server saw ${failing(leg, 3)} calls`);
      const answered = leg === "nested-generate" ? String(t.output).includes(BACKUP) : t.stored === `The final answer is ${BACKUP}.`;
      check(`${tag}-answered`, t.status === "completed" && answered, `${leg}: ${t.status}, ${leg === "nested-generate" ? JSON.stringify(t.output) : t.stored}`);
      seen.push(`${leg} ${failing(leg, 3)}`);
    }
    evidence(`calls ${seen.join(", ")}; the array's second model answered`);
  })
  .leg("ran-inside", "once the provider ran a search inside the call, the model is not asked again and the turn fails", async ({ turn, failing, backup, check, includes, evidence }) => {
    const t = await turn("ran-inside", 3);
    check("failed", t.status === "failed", `status ${t.status}`);
    includes("named", t.error, "server overloaded", "the stored error item");
    check("ran-once", failing("ran-inside", 3) === 1 && backup("ran-inside", 3) === 0, `the first server saw ${failing("ran-inside", 3)} calls, the second ${backup("ran-inside", 3)}`);
    evidence(`failed with "${t.error}" after one call`);
  })
  .run();

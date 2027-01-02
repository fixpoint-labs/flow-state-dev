/**
 * model-failures › it a cut-off answer is never passed off as whole (FIX-3436).
 *
 * Real AI SDK (`@ai-sdk/anthropic` through `createAiSdkModelResolver`) against
 * a local server that speaks Anthropic's streaming format and cuts a reply the
 * way a dropped stream does: it closes the response after half a sentence,
 * with no stop event and no error. Every leg runs its turn twice, at once: on
 * an in-process **host** and through a real `fsdev run`, the **cli** (`../turns.mts`).
 * A second turn in the host's session is the **next** reading: its request
 * body, as the server got it.
 *
 * Run: pnpm --dir goals exec tsx model-failures/a-cut-off-answer-is-never-passed-off-as-whole/run.mts
 * Control: GOAL_CONTROL=finish-hidden (every finish reason rewritten to `stop`).
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createAnthropic } from "@ai-sdk/anthropic";
import { actingAs } from "../../lib/index.mts";
import { goal, here } from "../../lib/goal.mts";
import { modelServer, type ModelServer, type Say, type Script } from "../../lib/scripted-model.mts";
import { anthropicReply } from "../anthropic.mts";
import { assistant, cliTurn, hostTurn, isAssistant, resolvePrincipal, type CliTurn } from "../turns.mts";

const CONFIG = here(import.meta.url, "app", "fsdev.config.mts");
const USER = "goal-user";
const nonce = randomUUID().slice(0, 8);
const HALF = `half-${nonce}`;
const ANSWER = `answer-${nonce}`;
const STEP1 = `Step one-${nonce} done.`;
const BACKUP = `backup-${nonce}`;
const SHORT = `short-${nonce}`;
const CUT_OFF = "stopped the answer before it finished";

const modelOf = (say: Say) => (say as unknown as { model?: string }).model ?? "goal";
const cut = (say: Say, n: number) => anthropicReply(say, modelOf(say), ["I was ", "saying ", `${HALF}-${n} `], "cut");
const answer = (say: Say, word = ANSWER) => anthropicReply(say, modelOf(say), ["The final ", "answer ", "is ", `${word}.`], "end_turn");
const ok = (say: Say) => anthropicReply(say, modelOf(say), ["ok."], "end_turn");

/** What each model does, call by call. */
const scripts: Record<string, Script> = {
  precut: (n, say) => cut(say, n),
  prelimit: (_n, say) => anthropicReply(say, "prelimit", ["Stopped ", "here."], "max_tokens"),
  cutonce: (n, say) => (n === 1 ? cut(say, n) : n === 2 ? answer(say) : ok(say)),
  cuttwice: (n, say) => (n <= 2 ? cut(say, n) : ok(say)),
  multistep: (n, say) => {
    if (n === 1) return anthropicReply(say, "multistep", [STEP1], "tool_use", { id: "toolu_1", name: "lookup", input: '{"q":"word"}' });
    if (n === 2) return cut(say, n);
    return n === 3 ? answer(say) : ok(say);
  },
  cutting: (n, say) => cut(say, n),
  answering: (_n, say) => answer(say, BACKUP),
  limit: (n, say) => (n === 1 ? anthropicReply(say, "limit", ["This reply ", `is ${SHORT} and`], "max_tokens") : ok(say)),
  filter: (n, say) => (n === 1 ? anthropicReply(say, "filter", ["This reply ", `is ${SHORT} and`], "refusal") : ok(say)),
  whole: (n, say) => (n === 1 ? answer(say) : ok(say)),
};

/** The model ids a leg calls, without the reading. */
const MODELS: Record<string, string[]> = {
  "cut-once": ["cutonce"],
  "cut-twice": ["cuttwice"],
  "multi-step": ["multistep"],
  "cut-in-list": ["cutting", "answering"],
  length: ["limit"],
  "content-filter": ["filter"],
  stop: ["whole"],
};
/** Legs that take a next turn, so its history can be read. */
const WITH_NEXT = new Set(["cut-once", "cut-twice", "multi-step", "length", "content-filter", "stop"]);
const CONTROL_LEGS = ["cut-once", "cut-twice", "cut-in-list", "length", "content-filter", "stop"];

/** The `finishReason` the assistant messages carry, `none` when no message has the key. */
const finishOf = (messages: ReadonlyArray<Record<string, unknown>>) =>
  messages.filter((m) => "finishReason" in m).map((m) => String(m.finishReason)).join(",") || "none";

/** One turn on the in-process host, and the next turn's request body where the leg reads one. */
async function readHost(http: ReturnType<typeof actingAs>, server: ModelServer, leg: string) {
  const turn = await hostTurn(http, "replies", leg);
  const id = `${MODELS[leg]![0]}.host`;
  // Calls the leg's first model had taken when the turn ended.
  const calls = server.calls.get(id) ?? 0;
  const live = turn.live.filter(isAssistant);
  const error = turn.stored.find((i) => i.type === "error") as { message?: string; code?: string } | undefined;
  if (!WITH_NEXT.has(leg)) return { ...turn, live, error, calls, next: undefined };
  const before = server.bodies.get(id)?.length ?? 0;
  const sent = await http.client.flow("replies").send(leg as never, { message: "And then?" } as never, { sessionId: turn.sessionId } as never);
  await sent.wait({ pollMs: 20, timeoutMs: 30_000 }).catch(() => undefined);
  return { ...turn, live, error, calls, next: server.bodies.get(id)?.[before] };
}

/** The next turn's history: its assistant lines' text, and the whole message list. */
function historyOf(body: Record<string, unknown> | undefined) {
  const messages = (body?.messages ?? []) as Array<{ role: string; content: unknown }>;
  const assistantText = messages.filter((m) => m.role === "assistant").map((m) => JSON.stringify(m.content)).join("\n");
  return { assistantText, all: JSON.stringify(messages) };
}

/** The provider's own stream on this server and pin, no FSD: the finish reason it reports, and whether it sent an error part. */
async function rawFinish(url: string, id: string): Promise<{ finishReason: string; errored: boolean }> {
  const model = createAnthropic({ baseURL: `${url}/v1`, apiKey: "goal" })(id);
  const { stream } = await model.doStream({ prompt: [{ role: "user", content: [{ type: "text", text: "go" }] }] } as never);
  let finishReason = "none";
  let errored = false;
  for await (const part of stream as unknown as AsyncIterable<{ type: string; finishReason?: { unified: string } }>) {
    if (part.type === "error") errored = true;
    if (part.type === "finish") finishReason = part.finishReason?.unified ?? "none";
  }
  return { finishReason, errored };
}

await goal("model-failures › it a cut-off answer is never passed off as whole", { model: "n/a", issue: "FIX-3436" })
  .control("finish-hidden", {
    mustFail: [
      "cut-once:stored", "cut-once:live", "cut-once:ndjson", "cut-once:calls",
      "cut-twice:failed", "cut-twice:code", "cut-twice:named", "cut-twice:calls", "cut-twice:next",
      "cut-in-list:stored", "cut-in-list:live", "cut-in-list:ndjson", "cut-in-list:calls",
      "length:stored", "length:live", "length:ndjson",
      "content-filter:stored", "content-filter:live", "content-filter:ndjson",
    ],
    legs: ["precondition", ...CONTROL_LEGS],
  })
  .setup(async ({ scratch, defer, control, say }) => {
    const server = await modelServer(scripts);
    defer(() => server.close());
    process.env.MODEL_URL = server.url;
    process.env.GOAL_CONTROL = control;
    const { buildHost, toolRuns } = await import("./app/host.mts");
    const http = actingAs(buildHost("host", { resolvePrincipal }) as never, USER);
    const env = { MODEL_URL: server.url, GOAL_CONTROL: control };
    const legs = Object.keys(MODELS).filter((id) => control === "" || CONTROL_LEGS.includes(id));
    say(`running ${legs.length} legs, each in-process and through fsdev run, at once`);
    const runs = new Map(legs.map((id) => [id, Promise.all([readHost(http, server, id), cliTurn(CONFIG, "replies", id, join(scratch, `${id}-capture.json`), env)])]));
    return { server, toolRuns, run: (id: string) => runs.get(id)! };
  })
  .leg("precondition", "the pinned Anthropic package, on its own, reports a cut stream as interrupted and a limit as length, with no error part", async ({ server, over, check, evidence }) => {
    const cutRead = await rawFinish(server.url, "precut.pre");
    const limitRead = await rawFinish(server.url, "prelimit.pre");
    const holds = cutRead.finishReason === "interrupted" && limitRead.finishReason === "length" && !cutRead.errored && !limitRead.errored;
    // Without the signal there is nothing for FSD to act on: CAN'T TELL, not FAIL.
    over("the provider reports the cut", holds ? [cutRead] : []);
    check("reported", holds, `cut ${JSON.stringify(cutRead)}, limit ${JSON.stringify(limitRead)}`);
    evidence(`the provider alone: cut finishes "${cutRead.finishReason}", limit "${limitRead.finishReason}", no error part`);
  })
  .leg("cut-once", "a reply cut off once is asked again, and every reading holds the second answer only", async ({ run, check, equal, evidence }) => {
    const [host, cli] = await run("cut-once");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const want = `The final answer is ${ANSWER}.`;
    equal("stored", assistant(host.stored), want, "the stored assistant text");
    const mixed = host.frames.filter((f) => f.includes(HALF) && f.includes(ANSWER));
    check("live", host.frames.at(-1) === want && mixed.length === 0, `last frame "${host.frames.at(-1)}"; ${mixed.length} frames hold both answers`);
    equal("ndjson", cli.ndjson, want, "fsdev run's joined text");
    check("calls", host.calls === 2, `the server saw ${host.calls} calls`);
    evidence(`${host.frames.length} live frames, none mixed; stored and ndjson hold "${want}"; 2 calls`);
  })
  .leg("cut-twice", "a reply cut off twice fails the turn with the cut-off named, and never reaches history as a reply", async ({ run, check, includes, evidence }) => {
    const [host, cli] = await run("cut-twice");
    check("failed", host.status === "failed" && cli.success === false, `host ${host.status}, cli success ${cli.success}`);
    check("code", host.error?.code === "provider_unavailable_error", `the error's code is ${host.error?.code}`);
    includes("named", host.error?.message, CUT_OFF, "the stored error item");
    check("calls", host.calls === 2, `the server saw ${host.calls} calls`);
    const next = historyOf(host.next);
    check("next", host.next !== undefined && !next.assistantText.includes(HALF), `next turn's assistant lines: ${next.assistantText}`);
    evidence(`failed with ${host.error?.code}: "${host.error?.message}" after 2 calls; the half answer is no reply in the next turn`);
  })
  .leg("multi-step", "only the cut step's half answer goes; the earlier step and its tool result stay", async ({ run, toolRuns, check, evidence }) => {
    const [host, cli] = await run("multi-step");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const text = assistant(host.stored);
    check("stored", text.includes(STEP1) && text.includes(ANSWER) && !text.includes(HALF), `stored "${text}"`);
    check("ndjson", cli.ndjson.includes(STEP1) && cli.ndjson.includes(ANSWER) && !cli.ndjson.includes(HALF), `ndjson "${cli.ndjson}"`);
    check("tool-once", toolRuns.get("lookup.host") === 1, `lookup ran ${toolRuns.get("lookup.host")} times`);
    const next = historyOf(host.next).all;
    check("next", next.includes(STEP1) && next.includes("found word") && next.includes(ANSWER) && !next.includes(HALF), `next turn's history: ${next}`);
    evidence(`step one and its tool result kept; only step two's half answer gone`);
  })
  .leg("cut-in-list", "a fallback list moves past a model that keeps cutting off, as its rules allow", async ({ run, check, equal, evidence }) => {
    const [host, cli] = await run("cut-in-list");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const want = `The final answer is ${BACKUP}.`;
    equal("stored", assistant(host.stored), want, "the stored assistant text");
    const mixed = host.frames.filter((f) => f.includes(HALF) && f.includes(BACKUP));
    check("live", host.frames.at(-1) === want && mixed.length === 0, `last frame "${host.frames.at(-1)}"; ${mixed.length} frames hold both answers`);
    equal("ndjson", cli.ndjson, want, "fsdev run's joined text");
    // A list's default `maxAttemptsPerModel` is 2: the cutting model gets two calls.
    check("calls", host.calls === 2, `the cutting model saw ${host.calls} calls`);
    evidence(`stored, live and ndjson hold the second model's "${want}" only; the first model had 2 calls`);
  })
  .leg("length", "a reply stopped at the token limit completes, marked length in every reading, and the mark is never sent to the model", ({ run, check, evidence }) => stoppedShort(run, "length", "length", check, evidence))
  .leg("content-filter", "a reply the content filter stopped completes, marked content-filter in every reading", ({ run, check, evidence }) => stoppedShort(run, "content-filter", "content-filter", check, evidence))
  .leg("stop", "a whole reply carries no finishReason in any reading", async ({ run, check, evidence }) => {
    const [host, cli] = await run("stop");
    check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
    const stored = host.stored.filter(isAssistant);
    check("stored", stored.length > 0 && finishOf(stored) === "none", `stored messages: ${finishOf(stored)}`);
    check("live", host.live.length > 0 && finishOf(host.live) === "none", `live messages: ${finishOf(host.live)}`);
    check("ndjson", cli.messages.length > 0 && finishOf(cli.messages) === "none", `ndjson messages: ${finishOf(cli.messages)}`);
    const next = historyOf(host.next).all;
    check("next", next.includes(ANSWER) && !next.includes("finishReason"), `next turn's history: ${next}`);
    evidence(`no finishReason on the reply in stored, live, ndjson or next`);
  })
  .run();

/** The `length` and `content-filter` legs: the turn completes, the reply keeps its text and says why it stopped. */
async function stoppedShort(
  run: (id: string) => Promise<[Awaited<ReturnType<typeof readHost>>, CliTurn]>,
  leg: string,
  reason: string,
  check: (tag: string, ok: boolean, detail: string) => boolean,
  evidence: (line: string) => void
) {
  const [host, cli] = await run(leg);
  check("completed", host.status === "completed" && cli.success === true, `host ${host.status}, cli success ${cli.success}`);
  const stored = host.stored.filter(isAssistant);
  const text = assistant(host.stored);
  check("stored", finishOf(stored) === reason && text.includes(SHORT), `stored "${text}", finishReason ${finishOf(stored)}`);
  check("live", finishOf(host.live) === reason && (host.frames.at(-1) ?? "").includes(SHORT), `live finishReason ${finishOf(host.live)}, last frame "${host.frames.at(-1)}"`);
  check("ndjson", finishOf(cli.messages) === reason && cli.ndjson.includes(SHORT), `ndjson "${cli.ndjson}", finishReason ${finishOf(cli.messages)}`);
  const next = historyOf(host.next).all;
  check("next", next.includes(SHORT) && !next.includes("finishReason"), `next turn's history: ${next}`);
  evidence(`completed; stored, live and ndjson carry finishReason "${reason}" and the text; next carries the text only`);
}

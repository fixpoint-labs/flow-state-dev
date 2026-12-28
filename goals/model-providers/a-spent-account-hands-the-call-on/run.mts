/**
 * model-providers › it a spent account hands the call on (FIX-3430, part 1).
 *
 * Run, from the repository root: node --import tsx goals/model-providers/a-spent-account-hands-the-call-on/run.mts
 * Controls: GOAL_CONTROL=any-403-moves, GOAL_CONTROL=first-provider-only.
 */
import { randomUUID } from "node:crypto";
import { actingAs, messageText, type CapturedItem } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { buildHost, type HostOptions } from "./app/host.mts";
import { standIns, type Reply, type Script } from "../providers.mts";

const OWN_FIRST = ["direct", "openrouter", "vercel"];
const SONNET = { model: "anthropic/claude-sonnet-5-6", routeOrder: OWN_FIRST };
const nonce = randomUUID().slice(0, 8);
const answered = (word: string): Reply => ({ text: `The answer is ${word}-${nonce}.` });
const spent: Reply = { status: 402, error: { type: "billing_error", message: "Out of budget." } };

/** Each provider's own ways of saying it is out of budget, beside a 402. */
const SPENT: Array<[name: string, host: HostOptions, first: string, reply: Reply]> = [
  ["anthropic-cap", SONNET, "anthropic", { status: 429, error: { type: "rate_limit_error", message: "Spend limit.", details: { error_code: "enforced_spend_limit_reached" } } }],
  ["anthropic-own-limit", SONNET, "anthropic", { status: 400, error: { type: "invalid_request_error", message: "You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC." } }],
  ["anthropic-credit", SONNET, "anthropic", { status: 400, error: { type: "invalid_request_error", message: "Your credit balance is too low to access the Anthropic API." } }],
  ["openai-credit", { model: "openai/gpt-6-luna", routeOrder: OWN_FIRST }, "openai", { status: 429, error: { type: "insufficient_quota", code: "credit_balance_exhausted", message: "No credit." } }],
  ["openai-limit", { model: "openai/gpt-6-luna", routeOrder: OWN_FIRST }, "openai", { status: 429, error: { type: "invalid_request_error", code: "organization_usage_limit_exceeded", message: "Limit." } }],
];
/** OpenRouter's budgets are 403s, so these start there and move to the maker's key. */
const SPENT_ROUTER = ["openrouter_guardrail_budget", "openrouter_workspace_budget", "openrouter_key_limit"];

const REFUSED: Array<[name: string, reply: Reply]> = [
  ["bad-request", { status: 400, error: { type: "invalid_request_error", message: "messages: field required" } }],
  ["policy", { status: 403, error: { type: "permission_error", message: "Blocked by policy." } }],
  ["region", { status: 401, error: { message: "Attempted to access resource from outside project geography EU", type: null, code: null } }],
  ["address", { status: 401, error: { type: "authentication_error", code: "ip_not_authorized", message: "This address isn't allowed." } }],
];

interface Turn {
  success: boolean;
  text: string;
  /** What the stored answer says it moved on from, as `account: reason`. */
  moved: string[];
  /** The gateway the stored answer names, or `undefined` for the maker's own key. */
  answeredBy?: string;
  error?: string;
}

/** One turn on a fresh host, read back from its session. */
async function turn({ message = "Look up the word.", ...options }: HostOptions & { message?: string }): Promise<Turn> {
  const http = actingAs(buildHost(options) as never, "goal-user");
  const flow = http.client.flow("asks");
  const sessionId = (await flow.createSession({ state: {} })).id;
  const sent = await flow.send("ask" as never, { message } as never, { sessionId } as never);
  await (sent as { wait(o: object): Promise<unknown> }).wait({ pollMs: 20, timeoutMs: 60_000 }).catch(() => undefined);
  const [request] = (await http.client.sessions.requests(sessionId, { includeItems: true, limit: 1 })) as unknown as Array<{ status: string; items?: CapturedItem[] }>;
  const items = request?.items ?? [];
  const answer = items.filter((i) => i.type === "message" && i.role === "assistant").at(-1) as (CapturedItem & { model?: { gateway?: string; fellBackFrom?: Array<{ via?: string; reason: string }> } }) | undefined;
  return {
    success: request?.status === "completed",
    text: answer === undefined ? "" : messageText(answer),
    moved: (answer?.model?.fellBackFrom ?? []).map((f) => `${f.via}: ${f.reason}`),
    answeredBy: answer?.model?.gateway,
    error: (items.find((i) => i.type === "error") as { message?: string } | undefined)?.message,
  };
}

const MOVE_ON = "packages/core/src/models/move-on.ts";

await goal("model-providers › it a spent account hands the call on", { model: "anthropic/claude-haiku-5.5 through OpenRouter (leg real)", issue: "FIX-3430", needs: ["OPENROUTER_API_KEY"] })
  .control("any-403-moves", {
    patches: [{ module: MOVE_ON, from: String.raw`if \(status === 402\) return true;`, to: "if (status === 402 || status === 403) return true;" }],
    mustFail: ["refused:policy:one-call"],
    alsoRed: ["refused:policy:failed"],
    legs: ["refused"],
  })
  .control("first-provider-only", {
    patches: [{ module: MOVE_ON, from: String.raw`const chain = chainOf\(error\);`, to: "const chain = chainOf(error); if (chain.length > 0) return undefined;" }],
    mustFail: ["limit:nonce"],
    alsoRed: ["limit:calls", "limit:names-both"],
    legs: ["limit"],
  })
  .setup(async ({ defer }) => {
    // The two gateways are found by their keys. Vercel's is a stand-in's on every leg.
    process.env.AI_GATEWAY_API_KEY = "goal";
    const providers = await standIns();
    defer(() => providers.close());
    return { providers };
  })
  .leg("healthy", "every call, the helper's included, goes to the maker's own key", async ({ providers, equal, includes, evidence }) => {
    providers.script((_a, n) => (n === 2 ? { tool: "lookup", args: { q: "word" } } : answered("anthropic")));
    const t = await turn(SONNET);
    equal("calls", providers.calls(), Array(3).fill("anthropic claude-sonnet-5-6"), "the calls the providers got");
    includes("nonce", t.text, `anthropic-${nonce}`, "the stored answer");
    equal("nothing-moved", t.moved, [], "what the turn says it moved on from");
    evidence("helper, tool step and answer: three calls, all to Anthropic");
  })
  .leg("limit", "a spent Anthropic key hands the same model to OpenRouter, and the turn stays there", async ({ providers, equal, includes, evidence }) => {
    const script: Script = (account, n) => (account === "anthropic" ? spent : n === 2 ? { tool: "lookup", args: { q: "word" } } : answered(account));
    providers.script(script);
    const t = await turn(SONNET);
    equal("calls", providers.calls(), ["anthropic claude-sonnet-5-6", ...Array(3).fill("openrouter anthropic/claude-sonnet-5.6")], "the calls the providers got");
    includes("nonce", t.text, `openrouter-${nonce}`, "the stored answer");
    equal("names-both", [t.answeredBy, ...t.moved], ["openrouter", "direct: out of budget (402)"], "who answered, and who didn't");
    evidence(`one 402 from Anthropic, then OpenRouter for the rest of the turn; the turn says "${t.moved[0]}"`);
  })
  .leg("limit-mid-turn", "a budget that runs out after a tool call hands over the rest of the turn", async ({ providers, equal, includes, evidence }) => {
    providers.script((account, n) => (account === "openrouter" ? answered(account) : n === 1 ? answered(account) : n === 2 ? { tool: "lookup", args: { q: "word" } } : spent));
    const t = await turn(SONNET);
    equal("calls", providers.calls(), [...Array(3).fill("anthropic claude-sonnet-5-6"), "openrouter anthropic/claude-sonnet-5.6"], "the calls the providers got");
    includes("nonce", t.text, `openrouter-${nonce}`, "the stored answer");
    equal("names-both", [t.answeredBy, ...t.moved], ["openrouter", "direct: out of budget (402)"], "who answered, and who didn't");
    evidence("Anthropic made the tool call, OpenRouter answered with its result");
  })
  .leg("reversed", "another model, with the order reversed", async ({ providers, equal, includes, evidence }) => {
    providers.script((account) => (account === "vercel" ? spent : answered(account)));
    const t = await turn({ model: "openai/gpt-6-luna", routeOrder: [...OWN_FIRST].reverse() });
    equal("calls", providers.calls(), ["vercel openai/gpt-6-luna", "openrouter openai/gpt-6-luna", "openrouter openai/gpt-6-luna"], "the calls the providers got");
    includes("nonce", t.text, `openrouter-${nonce}`, "the stored answer");
    equal("names-both", [t.answeredBy, ...t.moved], ["openrouter", "vercel: out of budget (402)"], "who answered, and who didn't");
    evidence("Vercel first, then OpenRouter; OpenAI's own key was never asked");
  })
  .leg("backup", "when nobody can serve the model, the backup answers and the turn says why", async ({ providers, equal, includes, evidence }) => {
    providers.script((account) => (account === "openai" ? answered(account) : spent));
    const t = await turn({ ...SONNET, backupModels: ["openai/gpt-6.1-sol"] });
    equal("calls", providers.calls(), ["anthropic claude-sonnet-5-6", "openrouter anthropic/claude-sonnet-5.6", "vercel anthropic/claude-sonnet-5.6", "openai gpt-6.1-sol", "openai gpt-6.1-sol"], "the calls the providers got");
    includes("nonce", t.text, `openai-${nonce}`, "the stored answer");
    equal("says-why", t.moved, ["direct", "openrouter", "vercel"].map((via) => `${via}: out of budget (402)`), "what the turn says it moved on from");
    evidence("three spent accounts, then the backup model on the OpenAI key");
  })
  .leg("spent", "every way a provider says it is out of budget moves on as a 402 does", async ({ providers, equal, includes, evidence }) => {
    const cases = [...SPENT, ...SPENT_ROUTER.map((source): (typeof SPENT)[number] => [source, { ...SONNET, routeOrder: ["openrouter", "direct"] }, "openrouter", { status: 403, error: { code: 403, message: "Budget.", metadata: { limit_source: source } } }])];
    for (const [name, options, first, reply] of cases) {
      providers.script((account) => (account === first ? reply : answered("next")));
      const t = await turn(options);
      includes(`${name}:nonce`, t.text, `next-${nonce}`, "the stored answer");
      equal(`${name}:one-call`, providers.calls().filter((c) => c.startsWith(`${first} `)).length, 1, "calls to the spent account");
    }
    evidence(`${cases.length} answers beside a 402, each moved on after one call`);
  })
  .leg("stalled", "a provider that takes the request and never answers is passed over, whichever kind of call it is", async ({ providers, equal, includes, evidence }) => {
    // The helper's call is the first one and isn't streamed; the answer's is streamed.
    for (const [name, before] of [["helper", 0], ["answer", 1]] as const) {
      providers.script((account, n) => (account === "anthropic" && n > before ? { silent: true } : answered(account)));
      const t = await turn({ ...SONNET, noReplyMs: 500 });
      equal(`${name}:calls`, providers.calls(), [...Array(before + 1).fill("anthropic claude-sonnet-5-6"), ...Array(2 - before).fill("openrouter anthropic/claude-sonnet-5.6")], "the calls the providers got");
      includes(`${name}:nonce`, t.text, `openrouter-${nonce}`, "the stored answer");
      equal(`${name}:names-both`, [t.answeredBy, ...t.moved], ["openrouter", "direct: no reply"], "who answered, and who didn't");
    }
    evidence("silent on the helper's call, then on the streamed answer: OpenRouter answered both, and Anthropic was not asked again");
  })
  .leg("refused", "a refused request goes to nobody else", async ({ providers, check, equal, evidence }) => {
    for (const [name, reply] of REFUSED) {
      providers.script((account) => (account === "anthropic" ? reply : answered(account)));
      const t = await turn({ ...SONNET, backupModels: ["openai/gpt-6.1-sol"] });
      check(`${name}:failed`, !t.success && t.error !== undefined, `completed with "${t.text}"`);
      equal(`${name}:one-call`, providers.calls(), ["anthropic claude-sonnet-5-6"], "the calls the providers got");
    }
    evidence("a bad request, a policy block a refused address and a region rule: one call each, then the turn failed");
  })
  .leg("real", "with Anthropic spent, the real OpenRouter takes our spelling of the model and answers", async ({ providers, equal, includes, evidence }) => {
    providers.script(() => spent, ["openrouter"]);
    const word = `real-${nonce}`;
    const t = await turn({ model: "anthropic/claude-haiku-5-5", routeOrder: OWN_FIRST, message: `Use the lookup tool on "${word}", then tell me exactly what it found.` });
    equal("first", providers.calls().slice(0, 2), ["anthropic claude-haiku-5-5", "openrouter anthropic/claude-haiku-5.5"], "the first calls");
    includes("nonce", t.text, word, "the stored answer");
    equal("names-both", [t.answeredBy, ...t.moved], ["openrouter", "direct: out of budget (402)"], "who answered, and who didn't");
    evidence(`real answer: "${t.text}"`);
  })
  .run();

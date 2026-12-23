/**
 * Goal check for the registry grammar on real routes. Contract: goal.md.
 *
 * Built on the goal DSL: legs g (generator strings), e (evaluator strings) and
 * r (the guard); `colon-off` is a switch this file reads, not a patch.
 *
 * Run: pnpm tsx goals/model-strings/registry-grammar/run.mts
 * Control: GOAL_CONTROL=colon-off (must FAIL on g:colon-text and e:colon-decision)
 */
import { spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import {
  boolean,
  defineFlow,
  evaluator,
  generator,
  DEFAULT_ORG_ID,
  type ModelResolver,
} from "@flow-state-dev/core";
import { parseModelString } from "@flow-state-dev/core/models";
import type { BlockTraceItem } from "@flow-state-dev/core/items";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { createModelResolver } from "@flow-state-dev/core";
import { createResponseEmitter } from "@flow-state-dev/engine/host";
import { z } from "zod";
import { REPO_ROOT, loadFixture, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

type Fixture = { question: string; ticket: string; urgent: string };
const fx = loadFixture<Fixture>(import.meta.url);

stripIntentOverrides();
delete process.env.FSDEV_DEFAULT_MODEL;

const HAS_OPENAI = Boolean(process.env.OPENAI_API_KEY);
/** OpenRouter needs its key and its AI SDK package, which this repo does not install. */
const HAS_OPENROUTER = (() => {
  if (!process.env.OPENROUTER_API_KEY) return false;
  try {
    createRequire(import.meta.url).resolve("@openrouter/ai-sdk-provider");
    return true;
  } catch {
    return false;
  }
})();

/** True when `s` is in the colon lane. A string the parser rejects is not. */
const isColon = (s: string) => {
  try {
    return parseModelString(s).type === "alias";
  } catch {
    return false;
  }
};

/**
 * Under `colon-off`, the resolver refuses every colon string, which is how
 * the colon lane looks when it is not there: the strings never reach a route.
 */
function withControl(base: ModelResolver, control: string): ModelResolver {
  if (control !== "colon-off") return base;
  const off = (s: string) => new Error(`colon lane off (control): "${s}"`);
  const wrapped = ((id: string, block?: string) => {
    if (isColon(id)) throw off(id);
    return base(id, block);
  }) as ModelResolver;
  wrapped.resolveId = (id) => base.resolveId(id);
  wrapped.resolveEvaluationModel = async (id, block) => {
    if (isColon(id)) throw off(id);
    return base.resolveEvaluationModel!(id, block);
  };
  return wrapped;
}

let seq = 0;
async function run(block: unknown, input: Record<string, unknown>, modelResolver: ModelResolver) {
  const requestId = `req_registry_grammar_${++seq}`;
  const flow = defineFlow({
    kind: "registry-grammar-goal",
    actions: { run: { inputSchema: z.record(z.unknown()), block: block as never } },
  })();
  const response = createResponseEmitter({ requestId, now: () => Date.now() });
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    input,
    requestId,
    userId: "goal_user",
    sessionId: `goal_session_${seq}`,
    stores: createInMemoryStores(),
    responseEmitter: response,
    runtimeConfig: { modelResolver },
  });
  const row = (response.getItems() as unknown as BlockTraceItem[]).find((i) => i.type === "block_trace");
  return { result, row };
}

/** Count requests that leave the process while `fn` runs. */
async function countingFetch<T>(fn: () => Promise<T>): Promise<{ value: T; requests: number }> {
  let requests = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
    requests += 1;
    return realFetch(...args);
  }) as typeof fetch;
  try {
    return { value: await fn(), requests };
  } finally {
    globalThis.fetch = realFetch;
  }
}

await goal("model-strings › it routes the registry grammar", { model: "openai/gpt-5.4-mini, typesafe-ai/jev", needs: ["AI_GATEWAY_API_KEY"] })
  // The resolver refuses every colon string: the colon lane switched off.
  .control("colon-off", { mustFail: ["g:colon-text", "e:colon-decision"] })
  .leg("g", "generator strings reach the route they name", async ({ control, fail, check, evidence }) => {
    const resolver = withControl(createModelResolver(), control);
    type Case = { model: string; gateway: string | undefined; id: string };
    const cases: Case[] = [
      { model: "vercel:openai/gpt-5.4-mini", gateway: "vercel", id: "gpt-5.4-mini" },
      // Bare slash: direct with a key, else the configured gateway.
      { model: "openai/gpt-5.4-mini", gateway: HAS_OPENAI ? undefined : "vercel", id: "gpt-5.4-mini" },
    ];
    if (HAS_OPENAI) cases.push({ model: "openai:gpt-5.4-mini", gateway: undefined, id: "gpt-5.4-mini" });
    if (HAS_OPENROUTER) {
      cases.push({ model: "openrouter:openai/gpt-oss-20b:free", gateway: "openrouter", id: "gpt-oss-20b" });
    } else {
      evidence("openrouter:openai/gpt-oss-20b:free not run (no OpenRouter key or package)");
    }

    for (const c of cases) {
      const block = generator({ name: "ask", model: c.model, prompt: fx.question });
      const { result, row } = await run(block, {}, resolver);
      const tag = isColon(c.model) ? "colon-text" : "slash-text";
      if (result.error !== undefined || typeof result.output !== "string" || result.output.trim() === "") {
        fail(tag, `${c.model} returned no text: ${result.error?.message ?? JSON.stringify(result.output)}`);
        continue;
      }
      const identity = row?.model;
      check("route", identity?.gateway === c.gateway, `${c.model} was served by gateway ${String(identity?.gateway)}, expected ${String(c.gateway)}`);
      check("id", String(identity?.actual).includes(c.id), `${c.model} answered as ${String(identity?.actual)}, expected an id containing ${c.id}`);
      evidence(`${c.model} -> "${result.output.trim().slice(0, 40)}" via ${identity?.gateway ?? "direct"} as ${identity?.actual}`);
    }

    // A pinned provider with no key fails naming the key; it never falls through.
    if (!HAS_OPENAI) {
      const { result } = await run(generator({ name: "ask", model: "openai:gpt-5.4-mini", prompt: fx.question }), {}, resolver);
      if (control !== "colon-off" && !/OPENAI_API_KEY/.test(result.error?.message ?? "")) {
        fail("pinned", `openai:gpt-5.4-mini with no OpenAI key did not fail naming it: ${result.error?.message ?? "it ran"}`);
      } else {
        evidence(`openai:gpt-5.4-mini (no OPENAI_API_KEY) refused: ${result.error?.message.slice(0, 80)}`);
      }
    }

    // Joined so this file does not quote the spelling the guard refuses.
    const legacy = ["vercel", "openai", "gpt-5.4-mini"].join("/");
    const { value: legacyRun, requests } = await countingFetch(() =>
      run(generator({ name: "ask", model: legacy, prompt: fx.question }), {}, resolver)
    );
    check("legacy", (legacyRun.result.error?.message ?? "").includes('"vercel:openai/gpt-5.4-mini"'), `${legacy} did not fail naming its colon spelling: ${legacyRun.result.error?.message ?? "it ran"}`);
    check("legacy", requests === 0, `${requests} request(s) left the process for ${legacy}`);
    evidence(`${legacy} refused with ${requests} requests`);
  })
  .leg("e", "evaluator strings reach the gateway and a registered provider", async ({ control, fail, check, evidence }) => {
    const resolver = withControl(createModelResolver(), control);
    const questions = { urgent: boolean(fx.urgent) };
    const gatewayEval = await run(
      evaluator({ name: "triage", model: "vercel:typesafe-ai/jev", inputSchema: z.object({ ticket: z.string() }), state: (i) => i.ticket, questions }),
      { ticket: fx.ticket },
      resolver
    );
    const gwAnswer = (gatewayEval.result.output as { answers?: Record<string, { probability?: number }> } | undefined)?.answers?.urgent;
    if (gatewayEval.result.error !== undefined || typeof gwAnswer?.probability !== "number") {
      fail("colon-decision", `vercel:typesafe-ai/jev returned no decision: ${gatewayEval.result.error?.message ?? JSON.stringify(gwAnswer)}`);
    } else {
      check("route", gatewayEval.row?.model?.gateway === "vercel", `vercel:typesafe-ai/jev reported gateway ${String(gatewayEval.row?.model?.gateway)}`);
      evidence(`vercel:typesafe-ai/jev P(urgent)=${gwAnswer.probability} via ${gatewayEval.row?.model?.gateway}`);
    }

    // Jev, re-wrapped so it carries no gateway record. "No gateway" can only come from the provider lookup.
    const jev = await createModelResolver().resolveEvaluationModel!("vercel:typesafe-ai/jev");
    const triage = {
      languageModel: () => {
        throw new Error("triage serves evaluation models only");
      },
      evaluationModel: (id: string) => {
        if (id !== "native") throw new Error(`triage has no evaluation model "${id}"`);
        return Object.create(jev as object);
      },
    };
    const providerResolver = withControl(createModelResolver({ providers: { triage } }), control);
    const providerEval = await run(
      evaluator({ name: "triage", model: "triage:native", inputSchema: z.object({ ticket: z.string() }), state: (i) => i.ticket, questions }),
      { ticket: fx.ticket },
      providerResolver
    );
    const pAnswer = (providerEval.result.output as { answers?: Record<string, { probability?: number }> } | undefined)?.answers?.urgent;
    if (providerEval.result.error !== undefined || typeof pAnswer?.probability !== "number") {
      fail("colon-decision", `triage:native returned no decision: ${providerEval.result.error?.message ?? JSON.stringify(pAnswer)}`);
    } else {
      check("route", providerEval.row?.model?.gateway === undefined, `triage:native reported gateway ${providerEval.row?.model?.gateway}; expected the provider lookup`);
      evidence(`triage:native P(urgent)=${pAnswer.probability} with no gateway in its identity`);
    }
  })
  .leg("r", "the guard passes the repo and refuses a planted slash multi-hop string", ({ check, evidence, defer }) => {
    const guard = () => spawnSync(process.execPath, ["scripts/validate-model-strings.mjs"], { cwd: REPO_ROOT, encoding: "utf8" });
    const clean = guard();
    check("clean", clean.status === 0, `the guard failed on the repo:\n${clean.stderr}`);
    const planted = join(REPO_ROOT, "goals/model-strings/registry-grammar/planted.tmp.ts");
    defer(() => rmSync(planted, { force: true }));
    writeFileSync(planted, `export const model = "${["vercel", "openai", "x"].join("/")}";\n`);
    const plantedStatus = guard().status;
    rmSync(planted, { force: true });
    check("planted", plantedStatus !== 0, "the guard passed with a planted slash multi-hop string");
    evidence(`guard: clean exit ${clean.status}, planted exit ${plantedStatus}`);
  })
  .run();

/**
 * `routeOrder`, `routeFirst`, `backupModels` and `allow`: which models may be
 * called, the same model at the next account, then another model. Every account is a hand-built instance that records its calls.
 */
import { APICallError } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModelResolver, type CreateModelResolverOptions } from "../../src/models/createModelResolver";
import { boolean, evaluator } from "../../src/blocks/evaluator";
import { generator } from "../../src/blocks/generator";
import { createMockContext, runForTest } from "../helpers";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const SONNET = "anthropic/claude-sonnet-5-6";
const messages = [{ role: "user", content: "hi" }];
const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 3, text: 3, reasoning: undefined },
};

/** A stand-in for each account, and the calls it got as `account model`. */
function accounts() {
  const calls: string[] = [];
  const down = new Map<string, { statusCode: number; body?: Record<string, unknown> }>();
  const model = (account: string) => (id: string) => {
    const called = () => {
      calls.push(`${account} ${id}`);
      const failure = down.get(account) ?? down.get(`${account} ${id}`);
      if (failure === undefined) return;
      throw new APICallError({
        message: "refused",
        url: "https://provider.example",
        requestBodyValues: {},
        statusCode: failure.statusCode,
        responseBody: JSON.stringify({ error: failure.body ?? {} }),
        isRetryable: failure.statusCode === 429,
      });
    };
    return new MockLanguageModelV3({
      modelId: id,
      doGenerate: async () => {
        called();
        return { content: [{ type: "text", text: `from ${account}` }], finishReason: { unified: "stop", raw: undefined }, usage, warnings: [] };
      },
      doStream: async () => {
        called();
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start" as const, id: "1" },
              { type: "text-delta" as const, id: "1", delta: `from ${account}` },
              { type: "text-end" as const, id: "1" },
              { type: "finish" as const, finishReason: { unified: "stop" as const, raw: undefined }, usage },
            ],
          }),
        };
      },
    });
  };
  const options: CreateModelResolverOptions = {
    env: {},
    providers: { anthropic: model("anthropic"), openai: model("openai") },
    gateways: { openrouter: { chat: model("openrouter") }, vercel: { languageModel: model("vercel") } },
    routeOrder: ["direct", "openrouter", "vercel"],
    retryPolicy: { maxAttemptsPerModel: 2, baseDelayMs: 1, maxDelayMs: 1 },
  };
  return { calls, down, options };
}

describe("createModelResolver: routeOrder and backupModels", () => {
  beforeEach(() => {
    for (const name of ["AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"]) vi.stubEnv(name, "");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  // The gateways list `claude-sonnet-5.6`, and Anthropic answers only `claude-sonnet-5-6`.
  // A model name copied from a gateway's list must work whether or not the app sets an order.
  it("asks Anthropic for a version in Anthropic's spelling, with an order or without one", async () => {
    for (const routeOrder of [["direct", "openrouter", "vercel"], undefined]) {
      const { calls, options } = accounts();
      await createModelResolver({ ...options, routeOrder })(dotted(SONNET)).generate({ messages });
      expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
    }
  });

  it("leaves the other dots in a model id alone, such as Bedrock's", async () => {
    const id = "us.anthropic.claude-sonnet-4-5-20250929-v1";
    for (const routeOrder of [["direct"], undefined]) {
      const { calls, options } = accounts();
      await createModelResolver({ ...options, routeOrder })(`anthropic/${id}`).generate({ messages });
      expect(calls).toEqual([`anthropic ${id}`]);
    }
  });

  it("asks the maker's own key first, and says nothing when it answers", async () => {
    const { calls, options } = accounts();
    const result = await createModelResolver(options)(SONNET).generate({ messages });
    expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
    expect(result.resolvedIdentity?.fellBackFrom).toBeUndefined();
  });

  it("asks the same model of the next account when one is spent, in that account's spelling, and records it", async () => {
    const { calls, down, options } = accounts();
    down.set("anthropic", { statusCode: 402 });
    const result = await createModelResolver(options)(SONNET).generate({ messages });
    expect(result.text).toBe("from openrouter");
    expect(calls).toEqual(["anthropic claude-sonnet-5-6", "openrouter anthropic/claude-sonnet-5.6"]);
    expect(result.resolvedIdentity).toMatchObject({
      gateway: "openrouter",
      fellBackFrom: [{ model: SONNET, via: "direct", reason: "out of budget (402)" }],
    });
  });

  it("moves on a streamed call too, and stamps what it moved from on the finish", async () => {
    const { down, options } = accounts();
    down.set("anthropic", { statusCode: 402 });
    let finish;
    for await (const chunk of createModelResolver(options)(SONNET).streamStep!({ messages })) if (chunk.type === "finish") finish = chunk;
    expect(finish?.resolvedIdentity?.fellBackFrom).toHaveLength(1);
    expect(finish?.fullResult?.resolvedIdentity?.fellBackFrom).toHaveLength(1);
  });

  // FIX-3430: tokens are counted to the account and key that served the call.
  it("names the account that served a call and the end of its key, never the key, and keeps both off the identity sent to clients", async () => {
    const { down, options } = accounts();
    const key = "sk-ant-secret-x4Qa";
    const resolver = createModelResolver({ ...options, keys: { anthropic: key } });
    const direct = await resolver(SONNET).generate({ messages });
    expect(direct.account).toEqual({ provider: "anthropic", key: "x4Qa" });
    expect(JSON.stringify(direct.resolvedIdentity)).not.toContain("x4Qa");

    down.set("anthropic", { statusCode: 402 });
    const chunks = [];
    for await (const chunk of resolver(SONNET).streamStep!({ messages })) chunks.push(chunk);
    // A gateway the app built hides its key: who served it is still known.
    expect(new Set(chunks.map((chunk) => JSON.stringify(chunk.account)))).toEqual(new Set([JSON.stringify({ provider: "openrouter", key: null })]));
  });

  it("does not guess that an app's own provider uses the key in the environment", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "sk-ant-secret-zzzz");
    const { options } = accounts();
    expect((await createModelResolver(options)(SONNET).generate({ messages })).account).toEqual({ provider: "anthropic", key: null });
  });

  it("passes over a spent account for a few minutes, then asks it again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { calls, down, options } = accounts();
    down.set("anthropic", { statusCode: 402 });
    const resolver = createModelResolver(options);
    await resolver(SONNET).generate({ messages });
    down.clear();
    calls.length = 0;

    const second = await resolver("anthropic/claude-opus-5-5").generate({ messages });
    expect(calls).toEqual(["openrouter anthropic/claude-opus-5.5"]);
    // The turn still says why it isn't on the first choice.
    expect(second.resolvedIdentity?.fellBackFrom).toMatchObject([{ via: "direct", reason: "out of budget (402)" }]);

    vi.advanceTimersByTime(6 * 60_000);
    calls.length = 0;
    await resolver(SONNET).generate({ messages });
    expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
  });

  it("asks an account that says it is spent with a 429 once, where the SDK would ask three times", async () => {
    const { calls, down, options } = accounts();
    down.set("openai", { statusCode: 429, body: { code: "credit_balance_exhausted" } });
    await createModelResolver(options)("openai/gpt-6.1-sol").generate({ messages });
    expect(calls).toEqual(["openai gpt-6.1-sol", "openrouter openai/gpt-6.1-sol"]);
  });

  it("asks everyone again when every account failed a moment ago, so topping one up works at once", async () => {
    const { down, options } = accounts();
    for (const account of ["anthropic", "openrouter", "vercel"]) down.set(account, { statusCode: 402 });
    const resolver = createModelResolver(options);
    await expect(resolver(SONNET).generate({ messages })).rejects.toThrow(/All models in group/);
    down.delete("openrouter");
    const result = await resolver(SONNET).generate({ messages });
    expect(result.text).toBe("from openrouter");
    expect(result.resolvedIdentity?.fellBackFrom?.map((f) => f.via)).toEqual(["direct"]);
  });

  it("a model one account doesn't serve leaves its other models there", async () => {
    const { calls, down, options } = accounts();
    down.set("anthropic claude-sonnet-5-6", { statusCode: 404 });
    const resolver = createModelResolver(options);
    await resolver(SONNET).generate({ messages });
    await resolver("anthropic/claude-opus-5-5").generate({ messages });
    expect(calls.at(-1)).toBe("anthropic claude-opus-5-5");
  });

  it("answers with a backup model when nobody can serve the one asked for", async () => {
    const { calls, down, options } = accounts();
    for (const account of ["anthropic", "openrouter", "vercel"]) down.set(account, { statusCode: 402 });
    const result = await createModelResolver({ ...options, backupModels: ["openai/gpt-6.1-sol"] })(SONNET).generate({ messages });
    expect(result.text).toBe("from openai");
    expect(calls.at(-1)).toBe("openai gpt-6.1-sol");
    expect(result.resolvedIdentity?.requested).toBe(SONNET);
    expect(result.resolvedIdentity?.fellBackFrom?.map((f) => f.via)).toEqual(["direct", "openrouter", "vercel"]);
  });

  it("says so when no key reaches the model asked for and a backup answers", async () => {
    const { options } = accounts();
    const result = await createModelResolver({ ...options, routeOrder: ["direct"], providers: { openai: options.providers!.openai }, backupModels: ["openai/gpt-6.1-sol"] })(SONNET).generate({ messages });
    expect(result.resolvedIdentity?.fellBackFrom).toEqual([{ model: SONNET, reason: "no key" }]);
  });

  // OpenRouter alone has these versions. Another account would get the prompt only to say it has no such model.
  it("asks only OpenRouter for its own version of a model, also when it is busy or not in the order", async () => {
    for (const routeOrder of [["direct", "openrouter", "vercel"], ["direct", "vercel"]]) {
      const { calls, down, options } = accounts();
      down.set("openrouter", { statusCode: 429 });
      await expect((async () => createModelResolver({ ...options, routeOrder })("openai/gpt-oss-20b:free").generate({ messages }))()).rejects.toThrow();
      expect(new Set(calls)).toEqual(new Set(routeOrder.includes("openrouter") ? ["openrouter openai/gpt-oss-20b:free"] : []));
    }
  });

  it("asks only OpenRouter for an id that puts several of its versions together, a refused call included", async () => {
    for (const model of ["openai/gpt-oss-20b:free:nitro", "openai/gpt-oss-20b:nitro:exacto"]) {
      const { calls, down, options } = accounts();
      down.set("openrouter", { statusCode: 429 });
      await expect(createModelResolver({ ...options, routeOrder: ["direct", "openrouter", "vercel"] })(model).generate({ messages })).rejects.toThrow();
      expect(new Set(calls)).toEqual(new Set([`openrouter ${model}`]));
    }
  });

  it("still asks the maker for an id that has a colon of its own, and an app's own provider for any id", async () => {
    const { calls, options } = accounts();
    const own = { ...options.providers, house: options.providers!.openai! };
    const resolver = createModelResolver({ ...options, providers: own });
    await resolver("openai/ft:gpt-6-luna:acme::abc123").generate({ messages });
    await resolver("house/small:free").generate({ messages });
    expect(calls).toEqual(["openai ft:gpt-6-luna:acme::abc123", "openai small:free"]);
  });

  it("sends a refused request to nobody else", async () => {
    const { calls, down, options } = accounts();
    down.set("anthropic", { statusCode: 403 });
    await expect(createModelResolver({ ...options, backupModels: ["openai/gpt-6.1-sol"] })(SONNET).generate({ messages })).rejects.toThrow("refused");
    expect(calls).toHaveLength(1);
  });

  it("keeps a named route on its own account", async () => {
    const { calls, down, options } = accounts();
    down.set("openrouter", { statusCode: 402 });
    await expect(createModelResolver({ ...options, backupModels: ["openai/gpt-6.1-sol"] })("openrouter:anthropic/claude-sonnet-5.6").generate({ messages })).rejects.toThrow();
    expect(calls).toEqual(["openrouter anthropic/claude-sonnet-5.6"]);
  });

  it("walks an intent's models through the accounts, backups last", async () => {
    const { calls, down, options } = accounts();
    for (const account of ["anthropic", "openrouter", "vercel"]) down.set(account, { statusCode: 402 });
    const resolver = createModelResolver({ ...options, defaultModel: SONNET, intents: { chat: [SONNET] }, backupModels: ["openai/gpt-6.1-sol"] });
    const result = await resolver("intent/chat").generate({ messages });
    expect(result.text).toBe("from openai");
    expect(calls).toHaveLength(4);
  });

  it("a generator's own list tries its second model before the backups", async () => {
    const { calls, down, options } = accounts();
    down.set("anthropic", { statusCode: 402 });
    down.set("openrouter", { statusCode: 402 });
    down.set("vercel", { statusCode: 402 });
    const resolveModel = createModelResolver({ ...options, backupModels: ["openai/gpt-6-luna"] });
    const block = generator({ name: "listed", model: [SONNET, "openai/gpt-6.1-sol"], prompt: "Say hi." });
    await runForTest(block, "hi", createMockContext({ resolveModel }));
    expect(calls.at(-1)).toBe("openai gpt-6.1-sol");
  });

  it.each([
    ["is spent", async () => { throw new APICallError({ message: "spent", url: "https://provider.example", requestBodyValues: {}, statusCode: 402 }); }],
    ["never answers", () => new Promise<never>(() => {})],
  ])("an evaluator follows the order, and an account that %s sends the next one elsewhere", async (_, answer) => {
    const asked: string[] = [];
    const evaluates = (account: string) => ({
      evaluationModel: (id: string) => ({
        specificationVersion: "v4",
        provider: account,
        modelId: id,
        supportedQuestionTypes: ["choice", "score", "boolean"],
        doEvaluate: async () => {
          asked.push(account);
          return answer();
        },
      }),
    });
    const resolveModel = createModelResolver({ env: {}, routeOrder: ["openrouter", "vercel"], gateways: { openrouter: evaluates("openrouter"), vercel: evaluates("vercel") } });
    const block = evaluator({ name: "judge", model: "typesafe-ai/jev", questions: { ok: boolean("Is it ok?") }, timeout: { stepMs: 20 } });
    await expect(runForTest(block, "state", createMockContext({ resolveModel }))).rejects.toThrow();
    await expect(runForTest(block, "state", createMockContext({ resolveModel }))).rejects.toThrow();
    expect(asked).toEqual(["openrouter", "vercel"]);
  });

  // One slow check must not send every reply to another account, or to a backup model.
  it("other models keep using an account after an evaluator there never answers, and move off it once it is spent", async () => {
    const { calls, options } = accounts();
    let answer = () => new Promise<never>(() => {});
    const openrouter = {
      ...(options.gateways!.openrouter as object),
      evaluationModel: (id: string) => ({ specificationVersion: "v4", provider: "openrouter", modelId: id, supportedQuestionTypes: ["boolean"], doEvaluate: () => answer() }),
    };
    const resolveModel = createModelResolver({ ...options, routeOrder: ["openrouter", "vercel"], gateways: { ...options.gateways, openrouter } } as CreateModelResolverOptions);
    const check = () => runForTest(evaluator({ name: "judge", model: "typesafe-ai/jev", questions: { ok: boolean("Is it ok?") }, timeout: { stepMs: 20 } }), "state", createMockContext({ resolveModel }));

    await expect(check()).rejects.toThrow("sent no answer");
    await resolveModel(SONNET).generate({ messages });
    expect(calls.splice(0)).toEqual(["openrouter anthropic/claude-sonnet-5.6"]);

    answer = async () => { throw new APICallError({ message: "spent", url: "https://provider.example", requestBodyValues: {}, statusCode: 402 }); };
    await expect(runForTest(evaluator({ name: "judge", model: "openai/gpt-6-luna", questions: { ok: boolean("Is it ok?") } }), "state", createMockContext({ resolveModel }))).rejects.toThrow("spent");
    await resolveModel(SONNET).generate({ messages });
    expect(calls).toEqual(["vercel anthropic/claude-sonnet-5.6"]);
  });

  it("asks the gateway for a gateway-only evaluation model, even when the app brought its library", async () => {
    const resolveModel = createModelResolver({
      env: {},
      routeOrder: ["direct", "vercel"],
      providers: { "typesafe-ai": () => ({}) },
      gateways: { vercel: { evaluationModel: (id: string) => ({ specificationVersion: "v4", provider: "vercel", modelId: id, supportedQuestionTypes: ["boolean"], doEvaluate: async () => ({}) }) } },
    } as CreateModelResolverOptions);
    expect(await resolveModel.resolveEvaluationModel!("typesafe-ai/jev")).toMatchObject({ provider: "vercel", modelId: "typesafe-ai/jev" });
  });

  // OpenRouter answers `typesafe-ai/jev` with "Model typesafe-ai/jev does not exist": it lists Jev under its own id.
  it("asks OpenRouter for Jev by OpenRouter's id, and every other gateway by the model string", async () => {
    const evaluates = (provider: string) => ({ evaluationModel: (modelId: string) => ({ specificationVersion: "v4", provider, modelId, supportedQuestionTypes: ["boolean"], doEvaluate: async () => ({}) }) });
    const gateways = { openrouter: evaluates("openrouter"), vercel: evaluates("vercel") } as unknown as CreateModelResolverOptions["gateways"];
    const jevOn = (routeOrder: string[]) => createModelResolver({ env: {}, routeOrder, gateways }).resolveEvaluationModel!("typesafe-ai/jev");
    expect(await jevOn(["direct", "openrouter", "vercel"])).toMatchObject({ provider: "openrouter", modelId: "~typesafe/jev-latest" });
    expect(await jevOn(["direct", "vercel", "openrouter"])).toMatchObject({ provider: "vercel", modelId: "typesafe-ai/jev" });
  });

  describe("routeFirst", () => {
    const first = { routeFirst: { [dotted("anthropic/claude-sonnet-5-6")]: "openrouter" } };

    it("starts one model at its own account, in either spelling, and leaves the others where the order says", async () => {
      const { calls, options } = accounts();
      const resolver = createModelResolver({ ...options, ...first });
      for (const model of [SONNET, dotted("anthropic/claude-sonnet-5-6"), "anthropic/claude-opus-5-5"]) await resolver(model).generate({ messages });
      expect(calls).toEqual(["openrouter anthropic/claude-sonnet-5.6", "openrouter anthropic/claude-sonnet-5.6", "anthropic claude-opus-5-5"]);
    });

    // A folder's settings are laid over the user's, and the two can spell one model two ways.
    it("takes the last of two spellings", async () => {
      const { calls, options } = accounts();
      await createModelResolver({ ...options, routeFirst: { ...first.routeFirst, [SONNET]: "vercel" } })(SONNET).generate({ messages });
      expect(calls).toEqual(["vercel anthropic/claude-sonnet-5.6"]);
    });

    it("goes on through the rest of the order when that account is spent, asking it once", async () => {
      const { calls, down, options } = accounts();
      for (const account of ["openrouter", "anthropic"]) down.set(account, { statusCode: 402 });
      const result = await createModelResolver({ ...options, ...first })(SONNET).generate({ messages });
      expect(calls).toEqual(["openrouter anthropic/claude-sonnet-5.6", "anthropic claude-sonnet-5-6", "vercel anthropic/claude-sonnet-5.6"]);
      expect(result.resolvedIdentity?.fellBackFrom?.map((f) => f.via)).toEqual(["openrouter", "direct"]);
    });

    it("stops at that account on a bad request, as the order does", async () => {
      const { calls, down, options } = accounts();
      down.set("openrouter", { statusCode: 400 });
      await expect(createModelResolver({ ...options, ...first })(SONNET).generate({ messages })).rejects.toThrow("refused");
      expect(calls).toHaveLength(1);
    });

    // Taking an account out of the order is how you say never to spend there.
    it("never asks an account the order leaves out", async () => {
      const { calls, down, options } = accounts();
      down.set("anthropic", { statusCode: 402 });
      await createModelResolver({ ...options, ...first, routeOrder: ["direct", "vercel"] })(SONNET).generate({ messages });
      expect(calls).toEqual(["anthropic claude-sonnet-5-6", "vercel anthropic/claude-sonnet-5.6"]);
    });

    it("applies to a backup model and to an evaluator's", async () => {
      const { calls, down, options } = accounts();
      for (const account of ["anthropic", "openrouter anthropic/claude-sonnet-5.6", "vercel"]) down.set(account, { statusCode: 404 });
      await createModelResolver({ ...options, backupModels: ["openai/gpt-6.1-sol"], routeFirst: { "openai/gpt-6.1-sol": "openrouter" } })(SONNET).generate({ messages });
      expect(calls.at(-1)).toBe("openrouter openai/gpt-6.1-sol");

      const evaluates = (provider: string) => ({ evaluationModel: (modelId: string) => ({ specificationVersion: "v4", provider, modelId, supportedQuestionTypes: ["boolean"], doEvaluate: async () => ({}) }) });
      const gateways = { openrouter: evaluates("openrouter"), vercel: evaluates("vercel") } as unknown as CreateModelResolverOptions["gateways"];
      const resolver = createModelResolver({ env: {}, gateways, routeFirst: { "typesafe-ai/jev": "vercel" } });
      expect(await resolver.resolveEvaluationModel!("typesafe-ai/jev")).toMatchObject({ provider: "vercel" });
    });

    it("refuses a route it doesn't know, and a name that isn't a model's", () => {
      expect(() => createModelResolver({ env: {}, routeFirst: { [SONNET]: "acme" } })).toThrow('"acme"');
      expect(() => createModelResolver({ env: {}, routeFirst: { [`openrouter:${SONNET}`]: "vercel" } })).toThrow("maker/model");
    });
  });

  // An app turns a model off so that nothing spends on it: hiding it from a list isn't enough.
  describe("allow", () => {
    const LUNA = "openai/gpt-6-luna";

    it("set alone, turns the default order on: a spent account moves on", async () => {
      const { calls, down, options } = accounts();
      down.set("anthropic", { statusCode: 402 });
      await createModelResolver({ ...options, routeOrder: undefined, allow: [SONNET] })(SONNET).generate({ messages });
      expect(calls).toEqual(["anthropic claude-sonnet-5-6", "openrouter anthropic/claude-sonnet-5.6"]);
    });

    it.each([
      ["by its name", (r: ReturnType<typeof createModelResolver>) => r(LUNA)],
      ["on a named account", (r: ReturnType<typeof createModelResolver>) => r(`openrouter:${LUNA}`)],
      ["with its maker's key named", (r: ReturnType<typeof createModelResolver>) => r("openai:gpt-6-luna")],
      ["by an intent with no other model", (r: ReturnType<typeof createModelResolver>) => r("intent/small")],
      ["in a list with no other model", (r: ReturnType<typeof createModelResolver>) => r.resolveList!([LUNA, "intent/small"])],
    ])("refuses a model it leaves out, asked for %s, and names it", (_, ask) => {
      const { calls, options } = accounts();
      const resolver = createModelResolver({ ...options, allow: [SONNET], defaultModel: SONNET, intents: { small: [LUNA] } });
      expect(() => ask(resolver)).toThrow(/gpt-6-luna.* not allowed in this app/);
      expect(calls).toEqual([]);
    });

    it("refuses one for an evaluator, and as the default model", async () => {
      const { options } = accounts();
      const resolver = createModelResolver({ ...options, allow: [SONNET], defaultModel: LUNA, intents: { chat: [] } });
      await expect(resolver.resolveEvaluationModel!("typesafe-ai/jev")).rejects.toThrow(/typesafe-ai\/jev.*not allowed/);
      expect(() => resolver("intent/chat")).toThrow(/gpt-6-luna.*not allowed/);
    });

    it("takes either spelling of a version", async () => {
      const { calls, options } = accounts();
      await createModelResolver({ ...options, allow: [dotted("anthropic/claude-sonnet-5-6")] })(SONNET).generate({ messages });
      expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
    });

    it("passes over one in a list for the next, and the answer says so", async () => {
      const { calls, options } = accounts();
      const result = await createModelResolver({ ...options, allow: [SONNET] }).resolveList!([LUNA, SONNET]).generate({ messages });
      expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
      expect(result.resolvedIdentity?.fellBackFrom).toEqual([{ model: LUNA, reason: "not allowed in this app" }]);
    });

    // Settings changes the list while the app runs: a model kept from an earlier call must not outlive its place on it.
    it("asks a function at each call, so a change applies to a model already used, an intent and an evaluator", async () => {
      const { calls, down, options } = accounts();
      let list = [SONNET, LUNA];
      const resolver = createModelResolver({ ...options, allow: () => list, backupModels: [LUNA], defaultModel: SONNET, intents: { small: [LUNA, SONNET] } });
      await resolver(LUNA).generate({ messages });
      await resolver("intent/small").generate({ messages });
      expect(calls.splice(0)).toEqual(["openai gpt-6-luna", "openai gpt-6-luna"]);

      list = [SONNET];
      expect(() => resolver(LUNA)).toThrow(/gpt-6-luna.*not allowed/);
      expect(() => resolver.resolveList!([LUNA])).toThrow(/gpt-6-luna.*not allowed/);
      await expect(resolver.resolveEvaluationModel!(LUNA)).rejects.toThrow(/gpt-6-luna.*not allowed/);
      expect(resolver.resolveId!("intent/small")).toBe(SONNET);
      await resolver("intent/small").generate({ messages });
      expect(calls.splice(0)).toEqual(["anthropic claude-sonnet-5-6"]);
      down.set("anthropic", { statusCode: 402 }).set("openrouter", { statusCode: 402 }).set("vercel", { statusCode: 402 });
      await expect(resolver(SONNET).generate({ messages })).rejects.toThrow(/gpt-6-luna: not allowed/);
      expect(calls.splice(0).filter((call) => call.includes("luna"))).toEqual([]);

      list = [SONNET, LUNA];
      await resolver(LUNA).generate({ messages });
      expect(calls).toEqual(["openai gpt-6-luna"]);
    });

    it("never calls a backup it leaves out, and names it when the call fails", async () => {
      const { calls, down, options } = accounts();
      down.set("anthropic", { statusCode: 402 });
      const resolver = createModelResolver({ ...options, routeOrder: ["direct"], allow: [SONNET], backupModels: [LUNA] });
      await expect(resolver(SONNET).generate({ messages })).rejects.toThrow(/gpt-6-luna: not allowed in this app/);
      expect(calls).toEqual(["anthropic claude-sonnet-5-6"]);
    });
  });

  it("refuses an order that names no route, one twice, or an intent as a backup", () => {
    expect(() => createModelResolver({ env: {}, routeOrder: ["direct", "acme"] })).toThrow('names "acme"');
    expect(() => createModelResolver({ env: {}, routeOrder: ["direct", "direct"] })).toThrow("twice");
    expect(() => createModelResolver({ env: {}, routeOrder: [] })).toThrow("at least one");
    expect(() => createModelResolver({ env: {}, backupModels: ["intent/chat"] })).toThrow("intent/*");
  });
});

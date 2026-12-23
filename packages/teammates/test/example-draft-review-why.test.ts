/** Which models a round of Draft Review is tried with, and what the user is told when none of them could write it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { createFallbackModel } from "@flow-state-dev/core/models";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Answer } from "../../../plugins/draft-review/ui/rules";
import { act, edit, reviewOf, SLUG, TEXT } from "./example-draft-review-host";
import { closePlugins, openPlugin, say } from "./example-plugin-host";

const KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "AI_GATEWAY_API_KEY", "OPENROUTER_API_KEY"];
beforeEach(() => KEYS.forEach((key) => vi.stubEnv(key, "")));
afterEach(async () => {
  vi.unstubAllEnvs();
  await closePlugins();
});

const FINE: Answer = { answers: [{ comment: 1, outcome: "unchanged", note: "Fine as it is." }], changes: [] };

/** An app whose models fail with the words `said` gives for them, grouped as the real resolver groups them. */
async function failing(said: (model: string) => string | null): Promise<{ client: Client; asked: string[] }> {
  const asked: string[] = [];
  const one = (modelId: string): GeneratorModel => {
    const step = async () => {
      asked.push(modelId);
      const words = said(modelId);
      if (words !== null) throw new Error(words);
      return say(JSON.stringify(FINE));
    };
    return { modelId, generate: step, generateStep: step };
  };
  const resolver = ((ids: string | string[]) =>
    typeof ids === "string"
      ? one(ids)
      : createFallbackModel({
          groupName: "test",
          models: ids.map((modelId) => ({ modelId, providerName: "any", model: one(modelId) })),
          retryPolicy: { maxAttemptsPerModel: 1, baseDelayMs: 1, maxDelayMs: 1 },
        })) as unknown as ModelResolver;
  const client = (await openPlugin(SLUG, { model: Object.assign(resolver, { resolveId: (id: string) => id }) })).client();
  await act(client, "open", { id: "r1", text: TEXT });
  await edit(client, "r1", [{ do: "comment", id: "c1", version: 1, span: null, text: "Shorter" }]);
  return { client, asked };
}
let rounds = 0;
async function troubleOf(client: Client): Promise<string | null> {
  await act(client, "revise", { id: "r1", round: `round-${rounds++}` });
  return (await reviewOf(client, "r1"))!.trouble;
}

describe("draft-review's models", () => {
  it("goes on to the next key when one is refused", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    const { client, asked } = await failing((model) => (model.startsWith("openai/") ? "Incorrect API key provided" : null));
    expect(await troubleOf(client)).toBeNull();
    expect(asked).toEqual(["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"]);
  });

  it("gives a gateway its turn when a provider's own key would hide it, and tries one key with three models at most", async () => {
    vi.stubEnv("AI_GATEWAY_API_KEY", "k");
    const { client, asked } = await failing(() => "Odd.");
    await troubleOf(client);
    expect(asked).toHaveLength(3);
    for (const key of KEYS.slice(0, 3)) vi.stubEnv(key, "k");
    asked.length = 0;
    await troubleOf(client);
    expect(asked.at(-2)).toBe("vercel:openai/gpt-6-sol");
  });
});

describe("why a draft-review round failed", () => {
  it("says there is no key when there is none", async () => {
    const { client } = await failing(() => 'No provider available for "openai". Install the provider package, set its API key.');
    expect(await troubleOf(client)).toMatch(/no model key.*Settings, under Keys, and restart Teammates.*send them again/);
  });

  it("turns what a provider says into plain words, once", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    let words = "";
    const { client } = await failing(() => words);
    for (const [said, told] of [
      ["Incorrect API key provided: sk-bad.", "OpenAI didn't accept its key."],
      ["You exceeded your current quota, please check your plan and billing details.", "OpenAI says this key has no credit left"],
      ["The model `gpt-6-sol` does not exist or you do not have access to it.", "OpenAI doesn't let this key use the models"],
      ["Rate limit reached for gpt-6-sol.", "OpenAI is too busy right now."],
      ["Cannot connect to API: getaddrinfo ENOTFOUND api.openai.com", "OpenAI couldn't be reached."],
      ["No provider available. Tried: direct package (failed to load). Set its API key.", "Teammates can't run OpenAI's models"],
      ["Something odd happened. More of it.", "OpenAI didn't answer. It said: “Something odd happened.”"],
    ] as const) {
      words = said;
      const why = (await troubleOf(client))!;
      expect(why.split(told)).toHaveLength(2);
      expect(why).toMatch(/Your comments are safe: send them again\.$/);
    }
  });

  it("names each provider that failed, and never shows a key", async () => {
    vi.stubEnv("OPENAI_API_KEY", "k");
    vi.stubEnv("ANTHROPIC_API_KEY", "k");
    const key = `sk-${"a1".repeat(20)}`;
    const { client } = await failing((model) => (model.startsWith("openai/") ? `Odd ${key}.` : "invalid x-api-key"));
    const why = (await troubleOf(client))!;
    expect(why).toContain("OpenAI didn't answer.");
    expect(why).toContain("Anthropic didn't accept its key.");
    expect(why).not.toContain(key);
  });
});

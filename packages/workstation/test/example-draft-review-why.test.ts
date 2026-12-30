/** Which model a round of Draft Review runs on, and what the user is told when it can't write. */
import { afterEach, describe, expect, it } from "vitest";
import type { Client } from "@flow-state-dev/client";
import { createFallbackModel } from "@flow-state-dev/core/models";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { Answer } from "../../../plugins/draft-review/ui/rules";
import { act, edit, reviewOf, SLUG, TEXT } from "./example-draft-review-host";
import { closePlugins, openPlugin, say } from "./example-plugin-host";

afterEach(closePlugins);

const FINE: Answer = { answers: [{ comment: 1, outcome: "unchanged", note: "Fine as it is." }], changes: [] };

/** An app whose model fails with the words `said` gives, in the group the real resolver puts it in, or answers when it gives none. */
async function failing(said: () => string | null): Promise<{ client: Client; asked: unknown[] }> {
  const asked: unknown[] = [];
  const step = async () => {
    const words = said();
    if (words !== null) throw new Error(words);
    return say(JSON.stringify(FINE));
  };
  const one: GeneratorModel = { modelId: "openai/any", generate: step, generateStep: step };
  const model = createFallbackModel({
    groupName: "intent/chat",
    models: [{ modelId: one.modelId, providerName: "openai", model: one }],
    retryPolicy: { maxAttemptsPerModel: 1, baseDelayMs: 1, maxDelayMs: 1 },
  });
  const resolver = ((id: unknown) => {
    asked.push(id);
    return model;
  }) as unknown as ModelResolver;
  const client = (await openPlugin(SLUG, { model: Object.assign(resolver, { resolveId: (id: string) => id }) })).client();
  await act(client, "open", { id: "r1", text: TEXT });
  await edit(client, "r1", [{ do: "comment", id: "c1", version: 1, span: null, text: "Shorter" }]);
  asked.length = 0;
  return { client, asked };
}
let rounds = 0;
async function troubleOf(client: Client): Promise<string | null> {
  await act(client, "revise", { id: "r1", round: `round-${rounds++}` });
  return (await reviewOf(client, "r1"))!.trouble;
}

describe("draft-review's model", () => {
  it("is the team's, whatever model that is, and no other", async () => {
    const { client, asked } = await failing(() => null);
    expect(await troubleOf(client)).toBeNull();
    expect(new Set(asked)).toEqual(new Set(["intent/chat"]));
  });
});

describe("why a draft-review round failed", () => {
  it("turns what the provider says into plain words and what to do", async () => {
    let words = "";
    const { client } = await failing(() => words);
    for (const [said, told] of [
      ['No model is configured for "intent/chat": the app sets no `models.intents.chat`.', "needs a newer Workstation. Update Workstation first."],
      ['No provider available for "openai". Tried: direct key (OPENAI_API_KEY is not set), gateways (none configured for this provider).', "no key that reaches the team's model. Add one under Keys in Settings, or choose another Model"],
      ["Incorrect API key provided: sk-bad.", "wasn't accepted. Check it in Settings, under Keys."],
      ["You exceeded your current quota, please check your plan and billing details.", "has no credit left or has reached its limit. Add credit"],
      ["API key budget exceeded. Current spend: $100.48, limit: $100.00.", "has no credit left or has reached its limit."],
      ["The model `gpt-6-sol` does not exist or you do not have access to it.", "Your key can't use the team's model."],
      ["Rate limit reached for gpt-6-sol.", "too busy right now. Wait a minute"],
      ["Cannot connect to API: getaddrinfo ENOTFOUND api.openai.com", "couldn't be reached. Check your internet"],
      ["Something odd happened. More of it.", "didn't answer. It said: “Something odd happened.”"],
    ] as const) {
      words = said;
      const why = (await troubleOf(client))!;
      expect(why).toContain(told);
      expect(why).toMatch(/Your comments are safe: send them again\.$/);
    }
  });

  it("never shows a key", async () => {
    const key = `sk-${"a1".repeat(20)}`;
    const { client } = await failing(() => `Odd ${key}.`);
    const why = (await troubleOf(client))!;
    expect(why).toContain("The team's model didn't answer.");
    expect(why).not.toContain(key);
  });
});

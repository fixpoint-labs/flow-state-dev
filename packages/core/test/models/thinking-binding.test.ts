/**
 * Anthropic thinking-block binding on resolver-built requests: which models
 * get `drop_block`, how it merges with the app's own thinking settings, and
 * which modes it leaves alone.
 */
import { describe, expect, it } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { createAiSdkModelResolver, MODEL_LIST } from "../../src/models";

describe("createAiSdkModelResolver — Anthropic thinking block binding", () => {
  async function sentProviderOptions(
    provider: string,
    modelId: string,
    providerOptions?: Record<string, unknown>
  ): Promise<any> {
    const model = new MockLanguageModelV3({
      provider,
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text: "ok" }],
        finishReason: { unified: "stop", raw: undefined },
        usage: {
          inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        },
        warnings: [],
      }),
    });
    await createAiSdkModelResolver(() => model)(`x/${modelId}`, "gen").generate({
      messages: [{ role: "user", content: "hi" }],
      providerOptions,
    });
    return model.doGenerateCalls[0]!.providerOptions;
  }

  // Sent as adaptive, these models' default: the API refuses a binding with no type on Sonnet 5.5.
  const dropBlock = { type: "adaptive", blockBinding: { prefixMismatchBehavior: "drop_block" } };

  it("asks a preserved-thinking model to drop stale thinking blocks, direct or through the gateway", async () => {
    for (const id of ["claude-opus-5-5", "claude-sonnet-5-5-20261101", "claude-fable-5-1", "claude-fable-5-2"]) {
      expect((await sentProviderOptions("anthropic.messages", id))?.anthropic?.thinking).toEqual(dropBlock);
    }
    expect((await sentProviderOptions("gateway", "anthropic/claude-opus-5.5"))?.anthropic?.thinking).toEqual(dropBlock);
  });

  // A model added to the shipped list without the binding fails a turn whose prompt changes between tool-loop steps.
  it("covers every Claude model the framework ships, but the ones named here as not binding their thinking", async () => {
    const unbound = ["claude-haiku-5-5"];
    const shipped = MODEL_LIST.map(({ id }) => id).filter((id) => id.startsWith("anthropic/")).map((id) => id.slice("anthropic/".length));
    expect(shipped).toEqual(expect.arrayContaining(["claude-opus-5-6", "claude-sonnet-5-6", ...unbound]));
    for (const id of shipped) {
      expect((await sentProviderOptions("anthropic.messages", id))?.anthropic?.thinking, id).toEqual(unbound.includes(id) ? undefined : dropBlock);
    }
  });

  it("keeps the app's adaptive thinking settings and other Anthropic options beside the binding", async () => {
    const sent = await sentProviderOptions("anthropic.messages", "claude-opus-5-5", {
      anthropic: { effort: "low", thinking: { type: "adaptive", display: "summarized" } },
    });
    expect(sent.anthropic).toEqual({
      effort: "low",
      thinking: { display: "summarized", ...dropBlock },
    });
  });

  it("leaves the request alone when the app chose its own binding or a mode that takes none", async () => {
    const own = { type: "adaptive", blockBinding: { prefixMismatchBehavior: "error" } };
    expect((await sentProviderOptions("anthropic.messages", "claude-opus-5-5", { anthropic: { thinking: own } })).anthropic.thinking).toEqual(own);
    for (const thinking of [{ type: "between_tools" }, { type: "disabled" }]) {
      expect((await sentProviderOptions("anthropic.messages", "claude-sonnet-5-5", { anthropic: { thinking } })).anthropic.thinking).toEqual(thinking);
    }
  });

  it("preserves the binding when the SDK would normalize enabled or disabled thinking", async () => {
    for (const id of ["claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5-1"]) {
      expect((await sentProviderOptions("anthropic.messages", id, { anthropic: { thinking: { type: "enabled", budgetTokens: 10000 } } })).anthropic.thinking).toEqual(dropBlock);
    }
    expect((await sentProviderOptions("anthropic.messages", "claude-opus-5-5", { anthropic: { thinking: { type: "disabled" } } })).anthropic.thinking).toEqual(dropBlock);
  });

  it("sends nothing to models without preserved thinking or outside Anthropic", async () => {
    expect(await sentProviderOptions("anthropic.messages", "claude-haiku-5-5")).toBeUndefined();
    expect(await sentProviderOptions("anthropic.messages", "claude-sonnet-4-6")).toBeUndefined();
    expect(await sentProviderOptions("gateway", "openai/gpt-6.1-sol")).not.toHaveProperty("anthropic");
    expect(await sentProviderOptions("openai.responses", "gpt-6.1-sol")).toBeUndefined();
  });
});

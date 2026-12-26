/** The line under a reply another account answered: a person must see whose budget paid, and why. */
import { describe, expect, it } from "vitest";
import { helperModel } from "../server/work-models.ts";
import { movedLine } from "../src/lib/model-moves";

const SONNET = "anthropic/claude-sonnet-5-6";

describe("movedLine", () => {
  it("says nothing for a reply the first choice gave", () => {
    expect(movedLine(undefined)).toBeUndefined();
    expect(movedLine({ actual: SONNET, gateway: "openrouter" })).toBeUndefined();
  });

  it("names who answered and why the first didn't, when the model is the same in the gateway's spelling", () => {
    expect(movedLine({ actual: SONNET.replace("5-6", "5.6"), gateway: "openrouter", fellBackFrom: [{ model: SONNET, via: "direct", reason: "out of budget (402)" }] })).toBe(
      "Answered through OpenRouter. Your Anthropic key: out of budget (402).",
    );
  });

  it("names a backup model, since the answer is another model's", () => {
    const fellBackFrom = [
      { model: SONNET, via: "direct", reason: "out of budget (402)" },
      { model: SONNET, via: "vercel", reason: "no reply" },
    ];
    expect(movedLine({ actual: "gpt-6.1-sol", fellBackFrom })).toBe("Answered by the backup model gpt-6.1-sol through your own key. Your Anthropic key: out of budget (402). Vercel: no reply.");
    expect(movedLine({ actual: "gpt-6.1-sol", fellBackFrom: [{ model: SONNET, reason: "no key" }] })).toContain(`${SONNET}: no key.`);
  });
});

describe("helperModel", () => {
  const order = ["direct", "openrouter", "vercel"];

  // With an Anthropic key and a Vercel key, helper calls went to Vercel and spent its budget.
  it("is the small model on the first account in the order that has a key", () => {
    expect(helperModel(order, { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" })).toBe("anthropic/claude-haiku-5-5");
    expect(helperModel(["vercel", "direct"], { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" })).toBe("openai/gpt-6-luna");
    expect(helperModel(order, {})).toBeUndefined();
    expect(helperModel(["direct"], { AI_GATEWAY_API_KEY: "g" })).toBeUndefined();
  });
});

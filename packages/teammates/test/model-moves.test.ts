/** The line under a reply another account answered: a person must see whose budget paid, and why. */
import { describe, expect, it } from "vitest";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { allowedModels, helperModel, ROUTES, routeOfKey } from "../server/work-models.ts";
import { movedLine } from "../src/lib/model-moves";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const SONNET = "anthropic/claude-sonnet-5-6";

// Settings files a key with no place in the order under Other services, away from the calls it pays for.
it("every key for direct model calls has a place in the order", () => {
  expect(DIRECT_API_KEY_NAMES.filter((name) => routeOfKey(name) === undefined)).toEqual([]);
});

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

  // Hiding these would tell a person their own model answered when a different one did.
  it("names a backup whose name only starts like the first choice's, or that failed on one account first", () => {
    const spent = { via: "direct", reason: "out of budget (429)" };
    expect(movedLine({ actual: "gpt-6-luna", fellBackFrom: [{ model: "openai/gpt-6", ...spent }] })).toContain("by the backup model gpt-6-luna");
    expect(movedLine({ actual: "openai/gpt-6-luna", gateway: "openrouter", fellBackFrom: [{ model: SONNET, ...spent }, { model: "openai/gpt-6-luna", ...spent }] })).toContain(
      "by the backup model openai/gpt-6-luna",
    );
  });

  it("does not call the same model a backup when the maker adds its release date", () => {
    const fellBackFrom = [{ model: "anthropic/claude-haiku-5-5", via: "direct", reason: "no reply" }];
    expect(movedLine({ actual: "claude-haiku-5-5-20261001", gateway: "vercel", fellBackFrom })).toBe("Answered through Vercel. Your Anthropic key: no reply.");
    expect(movedLine({ actual: "openai/gpt-6-2026-10-01", gateway: "openrouter", fellBackFrom: [{ model: "openai/gpt-6", reason: "no key" }] })).not.toContain("backup");
  });
});

describe("allowedModels", () => {
  it("is the shipped list with what was added and without what was turned off, in either spelling", () => {
    const shipped = allowedModels({});
    expect(shipped).toContain(SONNET);
    expect(allowedModels({ modelsAdded: ["xai/grok-6", dotted("anthropic/claude-sonnet-5-6")] })).toEqual([...shipped, "xai/grok-6"]);
    expect(allowedModels({ modelsAdded: ["xai/grok-6"], modelsOff: [dotted("anthropic/claude-sonnet-5-6"), "xai/grok-6"] })).toEqual(shipped.filter((model) => model !== SONNET));
  });

  // Each new install runs on these before anyone opens Settings.
  it("has every small model Teammates picks by itself", () => {
    const env = Object.fromEntries(DIRECT_API_KEY_NAMES.map((name) => [name, "key"]));
    for (const name of DIRECT_API_KEY_NAMES) expect(helperModel(ROUTES, { [name]: env[name] }, allowedModels({})), name).toBeDefined();
  });
});

describe("helperModel", () => {
  const order = ["direct", "openrouter", "vercel"];

  // With an Anthropic key and a Vercel key, helper calls went to Vercel and spent its budget.
  it("is the small model on the first account in the order that has a key", () => {
    const all = allowedModels({});
    expect(helperModel(order, { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, all)).toBe("anthropic/claude-haiku-5-5");
    expect(helperModel(["vercel", "direct"], { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, all)).toBe("openai/gpt-6-luna");
    expect(helperModel(order, {}, all)).toBeUndefined();
    expect(helperModel(["direct"], { AI_GATEWAY_API_KEY: "g" }, all)).toBeUndefined();
    // One turned off is passed over for the next account's, never called.
    expect(helperModel(order, { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, allowedModels({ modelsOff: [dotted("anthropic/claude-haiku-5-5")] }))).toBe("openai/gpt-6-luna");
  });
});

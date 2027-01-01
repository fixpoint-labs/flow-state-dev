/** The line under a reply another account answered: a person must see whose budget paid, and why. */
import { describe, expect, it } from "vitest";
import { DIRECT_API_KEY_NAMES } from "@flow-state-dev/core/harness";
import { helperModel, ROUTES, routeOfKey } from "../server/work-models.ts";
import { enabledModels } from "../server/model-list.ts";
import { movedLine } from "../src/lib/model-moves";

/** The spelling with a dot, `claude-opus-5.6`, as OpenRouter and Vercel list it. */
const dotted = (model: string) => model.replace(/-(\d+)$/, ".$1");

const SONNET = "anthropic/claude-sonnet-5-6";
const TEAM = "openai/gpt-6-sol";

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

  // A teammate saved with a model that Settings turned off answers on the team's: the line names the model and the two places to change it.
  it("says where to turn back on a model that was off, and calls the one that answered by its name, not a backup", () => {
    const off = [{ model: "openai/new", reason: "not allowed in this app" }];
    expect(movedLine({ actual: TEAM, requested: "openai/new", fellBackFrom: off })).toBe(
      `Answered by ${TEAM} through your own key. openai/new: not allowed in this app. To use openai/new, turn it on in Settings under Enabled models, or pick another model in Edit teammate.`,
    );
    expect(movedLine({ actual: TEAM, requested: "intent/plan", fellBackFrom: off })).toContain("or pick another model under Models by type of work.");
    expect(movedLine({ actual: "gpt-6.1-sol", fellBackFrom: [{ model: SONNET, reason: "no key" }] })).not.toContain("Enabled models");
  });

  it("does not call the same model a backup when the maker adds its release date", () => {
    const fellBackFrom = [{ model: "anthropic/claude-haiku-5-5", via: "direct", reason: "no reply" }];
    expect(movedLine({ actual: "claude-haiku-5-5-20261001", gateway: "vercel", fellBackFrom })).toBe("Answered through Vercel. Your Anthropic key: no reply.");
    expect(movedLine({ actual: "openai/gpt-6-2026-10-01", gateway: "openrouter", fellBackFrom: [{ model: "openai/gpt-6", reason: "no key" }] })).not.toContain("backup");
  });
});

describe("enabledModels", () => {
  it("is the shipped list with what was added and without what was turned off, in either spelling", () => {
    const shipped = enabledModels({ model: TEAM });
    expect(shipped).toContain(SONNET);
    expect(enabledModels({ model: TEAM, added: ["xai/grok-6", dotted("anthropic/claude-sonnet-5-6")] })).toEqual([...shipped, "xai/grok-6"]);
    expect(enabledModels({ model: TEAM, added: ["xai/grok-6"], off: [dotted("anthropic/claude-sonnet-5-6"), "xai/grok-6"] })).toEqual(shipped.filter((model) => model !== SONNET));
    // Turned off or never listed, the team's own still runs: else nobody could answer.
    for (const model of [SONNET, "acme/one"]) expect(enabledModels({ model, off: [model] })).toContain(model);
  });

  // Each new install runs on these before anyone opens Settings.
  it("has every small model Workstation picks by itself", () => {
    const env = Object.fromEntries(DIRECT_API_KEY_NAMES.map((name) => [name, "key"]));
    for (const name of DIRECT_API_KEY_NAMES) expect(helperModel(ROUTES, { [name]: env[name] }, enabledModels({ model: TEAM })), name).toBeDefined();
  });
});

describe("helperModel", () => {
  const order = ["direct", "openrouter", "vercel"];

  // With an Anthropic key and a Vercel key, helper calls went to Vercel and spent its budget.
  it("is the small model on the first account in the order that has a key", () => {
    const all = enabledModels({ model: TEAM });
    expect(helperModel(order, { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, all)).toBe("anthropic/claude-haiku-5-5");
    expect(helperModel(["vercel", "direct"], { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, all)).toBe("openai/gpt-6-luna");
    expect(helperModel(order, {}, all)).toBeUndefined();
    expect(helperModel(["direct"], { AI_GATEWAY_API_KEY: "g" }, all)).toBeUndefined();
    // One turned off is passed over for the next account's, never called.
    expect(helperModel(order, { ANTHROPIC_API_KEY: "a", AI_GATEWAY_API_KEY: "g" }, enabledModels({ model: TEAM, off: [dotted("anthropic/claude-haiku-5-5")] }))).toBe("openai/gpt-6-luna");
  });
});

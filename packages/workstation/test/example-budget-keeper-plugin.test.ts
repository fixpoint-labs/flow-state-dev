/**
 * The `budget-keeper` example plugin in the real Workstation host: what is packed, what its numbers
 * mean, and the blind comparison from the job to the switch. Its screens: `example-budget-keeper-ui.test.tsx`.
 */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { viewRef } from "@flow-state-dev/client";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import type { GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import { readCatalog } from "../../../plugins/budget-keeper/kit/catalog";
import { readPrices } from "../../../plugins/budget-keeper/kit/prices";
import { factsOf, fitLine, fitOf, fitsFor, leads, outsideFits, workOf } from "../../../plugins/budget-keeper/ui/fit";
import { LISTED } from "../../../plugins/budget-keeper/ui/listed";
import {
  amountOf, apply, begin, byGateway, byProvider, cheaperFor, csvOf, cutOff, type DayUsage, daysThisMonth, type Edit, ELSEWHERE, EMPTY, finish, gatewayName, gatewayOf, headline, heldBack, inForce, jobPrices, type Kept, longNote, LOST_AFTER, modelName, money, monthEnd, namedCosts, MOST_TRIES, overUnseen, percent, pickedSide, pricesOf, providerOf,
  Refused, type Shown, shown, type Source, spanOf, spendOf, stateOf, taskCost, TRIES, type Usage, unusedGateways, usageOver, verdictLine, verdictOf, whyNot, withTries,
} from "../../../plugins/budget-keeper/ui/rules";
import { callTool, closePlugins, openPlugin, type OpenedPlugin, packExample, say, scriptedModel } from "./example-plugin-host";

const SLUG = "budget-keeper";
const WRITER = "teammates.writer";
const [DEAR, CHEAP, UNKNOWN] = ["openai/gpt-6-sol", "openai/gpt-6-luna", "lab/secret-1"];
afterEach(closePlugins);

const list = { on: "2026-12-23", prices: { [DEAR]: [2, 10], [CHEAP]: [0.1, 0.5], "x/mid": [1, 5], "x/almost": [1.9, 9.5] }, long: { "x/mid": [100_000, 4, 20], [DEAR]: [200_000, 4, 15] } } as const;
const prices = pricesOf({}, list);
const model = (source: string, inputTokens: number, outputTokens = 0): Source => ({ source, kind: "model", billing: null, costUsd: null, runs: 1, unreported: 0, inputTokens, outputTokens });
const tool = (over: Partial<Source>): Source => ({ ...model("claude-code", 0), kind: "harness", ...over });
const by = (worker: string, ...bySource: Source[]): Usage => ({ worker, gone: false, bySource });
const name = (worker: string) => worker;

it("stores its records under its own name, where a user's saved budget is looked for", () => {
  const packed = readFileSync(new URL("../../../plugins/budget-keeper/kit/bundle.mjs", import.meta.url), "utf8");
  const named = [...packed.matchAll(/defineResource\(\{ ref: "([^"]+)"/g)].map((one) => one[1]);
  expect(named).toEqual(["budget-keeper/budget", "budget-keeper/prices", "budget-keeper/catalog"]);
  expect(packed.match(/defineResource\(/g)).toHaveLength(named.length);
});

describe("what the numbers mean", () => {
  it("shares the spend by money, not by tokens, when prices are known", () => {
    // Ed used ten times Ann's tokens, on a model twenty times cheaper.
    const spend = spendOf([by("Ed", model(CHEAP, 10_000_000)), by("Ann", model(DEAR, 1_000_000, 100_000))], prices);
    expect(spend.usd).toBeCloseTo(4);
    expect(headline(spend, name)).toBe("Ann costs 75% of your spend");
  });

  it("never turns an unknown price into $0, and says the share leaves it out", () => {
    const spend = spendOf([by("Ann", model(DEAR, 1_000_000)), by("Bo", model(UNKNOWN, 9_000_000)), by("Cy", tool({ billing: "subscription", inputTokens: 5 }))], prices);
    expect(spend.usd).toBeCloseTo(2);
    expect(spend.unpriced).toEqual([UNKNOWN]);
    // Work in a subscription has no price to look for.
    expect(spend.inPlan).toEqual(["claude-code"]);
    expect(spend.costs.find((one) => one.worker === "Bo")).toMatchObject({ usd: null, share: null });
    expect(headline(spend, name)).toBe("Ann is all of your priced spend");
    // Nothing priced at all: tokens, and it says tokens.
    const bare = spendOf([by("Ann", model(UNKNOWN, 300)), by("Bo", model(UNKNOWN, 100))], prices);
    expect(bare.usd).toBeNull();
    expect(headline(bare, name)).toBe("Ann uses 75% of your tokens");
  });

  it("gives parts that come to 100%, and names nobody on a tie", () => {
    const thirds = spendOf(["Ann", "Bo", "Cy"].map((worker) => by(worker, model(DEAR, 100))), prices);
    expect(thirds.costs.map((one) => one.part)).toEqual(["34%", "33%", "33%"]);
    expect(headline(thirds, name)).toBe("Your teammates share your spend evenly");
    const halves = spendOf([by("Ann", model(DEAR, 100)), by("Bo", model(DEAR, 100))], prices);
    expect(headline(halves, name)).toBe("Ann and Bo are 50% each of your spend");
  });

  it("uses a charge a coding tool reported as it is", () => {
    const spend = spendOf([by("Coder", tool({ billing: "api-key", costUsd: 3, inputTokens: 1, outputTokens: 1 })), by("Ann", model(DEAR, 500_000))], prices);
    expect(spend.costs[0]).toMatchObject({ worker: "Coder", usd: 3, share: 0.75 });
  });

  it("puts the user's own price before the list, and finds a model however its id is written", () => {
    const own = pricesOf(apply(EMPTY, { do: "price", model: "Anthropic/claude-haiku-5.5", price: [7, 9] }).own, LISTED);
    expect(own("anthropic/claude-haiku-5-5")).toEqual({ price: [7, 9], own: true });
    expect(own("openrouter:anthropic/claude-opus-5-6-20261101")).toEqual({ price: LISTED.prices["anthropic/claude-opus-5-6"], own: false, long: undefined });
    // A model the list doesn't have is unknown, not priced as its nearest relative.
    expect(own("anthropic/claude-opus-5-6-mega")).toBeNull();
  });

  it("prices a task at the models its teammate used on the days it ran, not at the dearest one around", () => {
    const at = (day: number) => Date.UTC(2026, 11, day, 12);
    const day = (on: number, ...bySource: Source[]) => ({ day: `2026-12-${on}`, worker: "Ann", bySource });
    const work = { assignee: "Ann", startedAt: at(20), completedAt: at(20) };
    // Its memory runs on the dear one and was called last, for a thousandth of the tokens.
    const spend = { harness: null, model: DEAR, inputTokens: 900_900, outputTokens: 90_090 };
    const days = [day(19, model(DEAR, 5_000_000, 500_000)), day(20, model(CHEAP, 900_000, 90_000), model(DEAR, 900, 90)), { ...day(20, model(DEAR, 9e9, 9e9)), worker: "Bo" }];
    const cost = taskCost(spend, work, days, prices);
    expect(cost!.how).toBe("about");
    expect(cost!.usd).toBeCloseTo(0.9 * 0.1 + 0.09 * 0.5 + 0.0009 * 2 + 0.00009 * 10);
    // The same tokens the day before, when Ann ran on the dear one.
    expect(taskCost(spend, { ...work, startedAt: at(19), completedAt: at(19) }, days, prices)!.usd).toBeCloseTo(0.9009 * 2 + 0.09009 * 10);
    // Nothing recorded for those days: the one model the task names.
    expect(taskCost(spend, work, [], prices)!.usd).toBeCloseTo(0.9009 * 2 + 0.09009 * 10);
  });

  it("gives both ends for a task on the day its teammate changed models, and one figure when their prices are near", () => {
    const work = { assignee: "Ann", startedAt: T0, completedAt: T0 };
    const spend = { harness: null, model: DEAR, inputTokens: 900_000, outputTokens: 90_000 };
    const on = (...bySource: Source[]) => [{ day: "2026-12-23", worker: "Ann", bySource }];
    const cost = taskCost(spend, work, on(model(DEAR, 900_000, 90_000), model(CHEAP, 900_000, 90_000)), prices)!;
    expect(cost.how).toBe("between");
    expect([cost.low, cost.high]).toEqual([expect.closeTo(0.135), expect.closeTo(2.7)]);
    // Dearer to read on one, dearer to write on the other: a turn on each can cost more than either alone.
    const crossed = pricesOf({}, { on: "2026-12-23", long: {}, prices: { "x/reads": [4, 5], "x/writes": [1, 20] } });
    const both = taskCost({ ...spend, inputTokens: 1_000_000, outputTokens: 1_000_000 }, work, on(model("x/reads", 5, 5), model("x/writes", 5, 5)), crossed)!;
    expect([both.low, both.high]).toEqual([expect.closeTo(6), expect.closeTo(24)]);
    const near = taskCost(spend, work, on(model(DEAR, 900_000, 90_000), model("x/almost", 900_000, 90_000)), prices)!;
    expect(near.how).toBe("about");
    expect(near.low).toBe(near.high);
  });

  it("claims no cost for a task whose tokens are mostly on a model without a price, or that a coding tool didn't report", () => {
    const work = { assignee: "Ann", startedAt: null, completedAt: T0 };
    const spend = { harness: null, model: CHEAP, inputTokens: 1_000, outputTokens: 0 };
    const on = (...bySource: Source[]) => [{ day: "2026-12-23", worker: "Ann", bySource }];
    expect(taskCost(spend, work, on(model(UNKNOWN, 500), model(CHEAP, 500)), prices)).toBeNull();
    expect(taskCost(spend, work, on(model(UNKNOWN, 50), model(CHEAP, 950)), prices)).not.toBeNull();
    expect(taskCost({ ...spend, model: UNKNOWN }, work, [], prices)).toBeNull();
    expect(taskCost({ ...spend, harness: "codex", costUsd: null }, work, [], prices)).toBeNull();
    expect(taskCost({ ...spend, harness: "claude-code", costUsd: 0.4 }, work, [], prices)).toEqual({ usd: 0.4, low: 0.4, high: 0.4, how: "reported" });
  });

  it("says when what a teammate cost is only a part", () => {
    const [cost] = spendOf([by("Ann", model(DEAR, 1_000_000), model(UNKNOWN, 5))], prices).costs;
    expect(cost).toMatchObject({ usd: 2, partial: true });
    expect(spendOf([by("Cy", tool({ billing: "api-key", costUsd: 3, runs: 3, unreported: 1 }))], prices).costs[0]!.partial).toBe(true);
    expect(spendOf([by("Ann", model(DEAR, 5), tool({ billing: "subscription" }))], prices).costs[0]!.partial).toBe(false);
  });

  it("reads an amount however it is written, and never one that could be two", () => {
    expect(["1250.50", "$1,250.50", "12,50", "1,250", " 20 ", ".5", "0"].map(amountOf)).toEqual([1250.5, 1250.5, 12.5, 1250, 20, 0.5, 0]);
    expect(["1.000,50", "€50", "12,5000", "-3", "1e3", "", "0,125,000"].map(amountOf)).toEqual([null, null, null, null, null, null, null]);
  });

  it("warns where a saving doesn't hold for long prompts, and only there", () => {
    expect(longNote(prices, DEAR, "x/mid")).toBe("Mid costs 4 times as much for a prompt over 100K tokens.");
    expect(longNote(prices, "x/mid", DEAR)).toBeNull();
    expect(longNote(prices, DEAR, CHEAP)).toBeNull();
    // A price of the user's own is taken as it is.
    expect(longNote(pricesOf({ "x/mid": [1, 5] }, list), DEAR, "x/mid")).toBeNull();
  });

  it("gives the real reason two models can't be compared", () => {
    expect(whyNot(list, DEAR, CHEAP)).toBeNull();
    expect(whyNot(list, DEAR, UNKNOWN)).toContain("isn't on the public price list");
    expect(whyNot(LISTED, "openai/gpt-5.5-pro", CHEAP)).toContain("GPT 5.5 Pro is over the price limit");
  });

  it("offers only models worth it, on the work that would move, and puts one your picks spoke against last", () => {
    const [cost] = spendOf([by("Ann", model(DEAR, 1_000_000), model("x/mid", 9_000_000))], prices).costs;
    const all = ["x/almost", "x/mid", DEAR, CHEAP, UNKNOWN];
    const offers = cheaperFor(cost!, DEAR, all, prices, []);
    expect(offers.map((one) => one.model)).toEqual([CHEAP, "x/mid"]);
    // Only the dear model's own $2 moves, not the $9 on the other.
    expect(offers[0]!.usd).toBeCloseTo(1.9);
    // So 95% off that model's work is far less off all that Ann cost.
    expect(offers[0]!.saves).toBeCloseTo(0.95);
    expect(offers[0]!.ofAll).toBeCloseTo(1.9 / 11);
    const lost = judged(["from"]);
    expect(heldBack(verdictOf(shown(lost).tries, "Ann", DEAR, CHEAP))).toBe(true);
    expect(cheaperFor(cost!, DEAR, all, prices, shown(lost).tries).map((one) => one.model)).toEqual(["x/mid", CHEAP]);
  });

  it("rounds without lying, and reads plainly", () => {
    expect([percent(0.004), percent(0.9999), percent(1), percent(0.64)]).toEqual(["under 1%", "over 99%", "100%", "64%"]);
    expect([money(15), money(3.4), money(0.0042), money(0.00001), money(0)]).toEqual(["$15", "$3.40", "0.42¢", "under 0.01¢", "$0"]);
    expect(jobPrices(0.0026, 0.00006)).toEqual([{ usd: "$2.60", per: "for 1,000 answers like this" }, { usd: "$0.06", per: "for 1,000 answers like this" }]);
    expect(jobPrices(0.2, null)).toEqual([{ usd: "$0.20", per: "for this answer" }, { usd: "?", per: "cost not known" }]);
    expect([modelName("openai/gpt-6-luna"), modelName("anthropic/claude-sonnet-5-6"), modelName("claude-haiku-5.5-20261001")]).toEqual(["GPT 6 Luna", "Sonnet 5.6", "Haiku 5.5"]);
    expect(daysThisMonth(Date.UTC(2026, 11, 1, 0, 5))).toBe(1);
  });

  it("reads the public list's per-token prices as per-million, and leaves out what isn't a priced language model", () => {
    const entry = (id: string, type: string, input: string | null) => ({ id, type, pricing: { input, output: "0.00001" } });
    const read = readPrices({ data: [entry("a/b", "language", "0.000002"), entry("a/b-batch", "language", "0.000001"), entry("a/pic", "image", "0.1"), { id: "a/none", type: "language" }] }, Date.UTC(2026, 11, 24));
    expect(read).toEqual({ on: "2026-12-24", prices: { "a/b": [2, 10] }, long: {} });
    const tier = (cost: string, min: number) => ({ cost, min });
    const tiered = { id: "a/long", type: "language", pricing: { input: "0.000001", output: "0.000005", input_tiers: [tier("0.000001", 0), tier("0.000004", 100_001)], output_tiers: [tier("0.000005", 0), tier("0.00002", 100_001)] } };
    const flat = { ...tiered, id: "a/flat", pricing: { ...tiered.pricing, input_tiers: [tier("0.000001", 0), tier("0.000001", 100_001)] } };
    expect(readPrices({ data: [tiered, flat] }, 0).long).toEqual({ "a/long": [100_000, 4, 20] });
    expect(() => readPrices({ data: [] }, 0)).toThrow("empty");
  });
});

const T0 = Date.UTC(2026, 11, 23, 12);
const asked = (id: string, first: "from" | "to" = "to") => ({ id, worker: "Ann", name: "Ann", job: "Write it", from: DEAR, to: CHEAP, first, at: T0, run: "r" });
const came = { answers: { from: "Dear words", to: "Cheap words" }, used: { from: { input: 10, output: 5 }, to: { input: 10, output: 4 } }, why: null };
/** A record with one judged try for each side picked. */
function judged(sides: ("from" | "to" | "same")[]): Kept {
  return sides.reduce<Kept>((now, side, at) => {
    const id = `t${at}`;
    const answered = finish(begin(now, asked(id)), asked(id), came, T0);
    return apply(answered, { do: "pick", id, pick: side === "same" ? "same" : side === "to" ? "first" : "second" });
  }, EMPTY);
}

describe("which model fits a kind of work", () => {
  const entry = (id: string, over: object = {}) => ({ id, description: "", architecture: { input_modalities: ["text"], output_modalities: ["text"] }, supported_parameters: ["tools"], ...over });
  const scored = (id: string, coding: number | null, elo?: number) =>
    entry(id, { benchmarks: { artificial_analysis: { coding_agent_index: coding }, ...(elo === undefined ? {} : { design_arena: [{ arena: "models", category: "website", elo }] }) } });
  const tokens = { input: 900_000, output: 100_000 };
  const costs = pricesOf({}, { on: "2026-12-28", prices: { "a/now": [2, 10], "a/same-price": [2, 10], "a/cheap": [0.2, 1], "a/bit-cheaper": [1.8, 9], "a/dear": [4, 20], "z/out": [1, 5], "z/out-worse": [1, 5] }, long: {} });
  const weigh = (listed: object[], work = "coding") => ({ work: workOf(work), facts: factsOf(readCatalog({ data: listed }, 0)), prices: costs });

  it("reads the public list, and leaves out what isn't one text model you could name", () => {
    const { models } = readCatalog(
      {
        data: [
          { ...scored("openai/gpt-6-luna", 26, 1262.04), description: "Fast, see [the post](https://evil.example).", created: 1_791_397_883, context_length: 1_050_000, architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } },
          scored("openai/gpt-6-luna:batch", 99),
          scored("~openai/latest", 99),
          entry("x/painter", { architecture: { input_modalities: ["text"], output_modalities: ["image"] } }),
          { id: 5 },
          entry("x/unscored", { benchmarks: { artificial_analysis: { coding_agent_index: "high" }, design_arena: [null, { arena: "models" }] } }),
        ],
      },
      7,
    );
    expect(models).toEqual([
      { id: "openai/gpt-6-luna", about: "Fast, see the post.", added: "2026-10-07", context: 1_050_000, reads: ["image"], tools: true, scores: { coding: 26, websites: 1262 } },
      { id: "x/unscored", about: "", added: null, context: null, reads: [], tools: true, scores: {} },
    ]);
    // An answer without one score would wipe out a good list.
    expect(() => readCatalog({ data: [entry("x/unscored")] }, 7)).toThrow(/empty/);
  });

  it("finds a model however its id is written, and never takes a longer name for it", () => {
    const facts = factsOf(readCatalog({ data: [scored("z-ai/glm-5.4", 50), scored("z-ai/glm-5.4-pro", 70)] }, 0));
    expect(facts("zai/glm-5-4")?.scores.coding).toBe(50);
    expect(facts("zai/glm-5")).toBeUndefined();
  });

  it("calls a model a better fit only when nothing is given up for it", () => {
    const at = (to: string, score: number | null) => fitOf(weigh([scored("a/now", 50), scored(to, score)]), "a/now", to, tokens)?.why ?? null;
    expect(at("a/same-price", 60)).toBe("stronger");
    expect(at("a/cheap", 48)).toBe("cheaper");
    expect(at("a/cheap", 60)).toBe("both");
    // Stronger but dearer, or cheaper but weaker, is a trade. A few points or a few cents are neither.
    expect(at("a/dear", 90)).toBeNull();
    expect(at("a/cheap", 40)).toBeNull();
    expect(at("a/same-price", 52)).toBeNull();
    expect(at("a/bit-cheaper", 50)).toBeNull();
    // Without a score or a price nothing is claimed.
    expect(at("a/cheap", null)).toBeNull();
    expect(at("a/unpriced", 90)).toBeNull();
  });

  it("weighs a rating on its own scale, where 20 points are nothing", () => {
    const listed = [scored("a/now", null, 1300), scored("a/same-price", null, 1320), scored("a/cheap", null, 1280)];
    expect(fitOf(weigh(listed, "websites"), "a/now", "a/same-price", tokens)).toBeNull();
    expect(fitOf(weigh(listed, "websites"), "a/now", "a/cheap", tokens)?.why).toBe("cheaper");
  });

  it("offers the strongest and the cheapest, and says each in words", () => {
    const weighing = weigh([scored("a/now", 50), scored("a/same-price", 60), scored("a/cheap", 49)]);
    const fits = fitsFor(weighing, "a/now", ["a/now", "a/same-price", "a/cheap"], tokens);
    expect(fits.map((one) => fitLine(one, weighing.work, percent))).toEqual(["Scores 10 points higher and costs the same.", "Scores about the same (1 point lower) and costs 90% less."]);
  });

  it("suggests from outside only what beats one of the team's and nothing else beats", () => {
    const weighing = weigh([scored("a/now", 50), scored("a/cheap", 20), scored("z/out", 55), scored("z/out-worse", 54), scored("a/dear", 90)]);
    const found = outsideFits(weighing, ["a/now", "a/cheap"], ["a/now", "z/out", "z/out-worse", "a/dear"], tokens, 4);
    expect(found.map(({ model, than, why }) => ({ model, than, why }))).toEqual([{ model: "z/out", than: "a/now", why: "both" }]);
  });

  it("says a model leads only where another of the team's was measured too", () => {
    const facts = factsOf(readCatalog({ data: [scored("a/now", 50, 1300), scored("a/cheap", 20)] }, 0));
    expect(leads(facts, "a/now", ["a/now", "a/cheap"]).map((one) => one.id)).toEqual(["coding"]);
  });
});

describe("days and providers", () => {
  it("covers whole UTC days, as the records do, also over the turn of a month", () => {
    const at = Date.parse("2027-01-01T21:43:00Z");
    const said = (period: Parameters<typeof spanOf>[0]) => Object.values(spanOf(period, at)).map((end) => new Date(end).toISOString().slice(0, 16));
    expect(said("today")).toEqual(["2027-01-01T00:00", "2027-01-02T00:00"]);
    expect(said("yesterday")).toEqual(["2026-12-31T00:00", "2027-01-01T00:00"]);
    expect(said("week")).toEqual(["2026-12-26T00:00", "2027-01-02T00:00"]);
    expect(said("month")).toEqual(["2027-01-01T00:00", "2027-01-02T00:00"]);
  });

  const via = (provider: string | null, one: Source): Source => ({ ...one, provider });

  it("adds a period's days up by teammate, and keeps who served each model apart when asked", () => {
    const at = Date.parse("2026-12-30T12:00:00Z");
    const days: DayUsage[] = [
      { day: "2026-12-30", worker: "Ann", bySource: [via("openai", model(DEAR, 10, 1)), via("openrouter", model(DEAR, 20, 2))] },
      { day: "2026-12-29", worker: "Ann", bySource: [model(DEAR, 40, 4)] },
      { day: "2026-12-01", worker: "Ed", bySource: [model(DEAR, 80)] },
    ];
    const tokens = (...of: Parameters<typeof usageOver>) => usageOver(...of).map((one) => [one.worker, one.gone, one.bySource.map((source) => source.inputTokens)]);
    const here = (worker: string) => worker === "Ann";
    expect(tokens(days, "today", at, here)).toEqual([["Ann", false, [30]]]);
    expect(tokens(days, "yesterday", at, here)).toEqual([["Ann", false, [40]]]);
    expect(tokens(days, "month", at, here)).toEqual([["Ann", false, [70]], ["Ed", true, [80]]]);
    expect(tokens(days, "week", at, here, true)).toEqual([["Ann", false, [10, 20, 40]]]);
  });

  it("adds the same spend up by who makes the model and by what it went through, and never guesses a gateway that wasn't kept", () => {
    const spend = spendOf(
      [by("Ann", via("openai", model(DEAR, 1_000_000)), via("openrouter", model(DEAR, 1_000_000))), by("Bo", via("vercel", model("x/mid", 1_000_000)), model(CHEAP, 10_000_000)), by("Cy", tool({ billing: "subscription", inputTokens: 5 }))],
      prices,
    );
    const total = (parts: readonly { usd: number | null }[]) => parts.reduce((sum, one) => sum + (one.usd ?? 0), 0);
    // OpenRouter and your own key reach the same maker, so the provider's part holds both.
    const makers = byProvider(spend);
    expect(makers.map((one) => [one.of, one.usd])).toEqual([["openai", 5], ["x", 1], ["anthropic", null]]);
    // A coding tool on a subscription has no price to look for.
    expect(makers[2]!.partial).toBe(false);
    const gateways = byGateway(spend);
    expect(gateways.map((one) => [gatewayName(one.of), one.usd])).toEqual([["Your own keys", 2], ["OpenRouter", 2], ["Not recorded", 1], ["Vercel AI Gateway", 1], ["Coding tools", null]]);
    expect([total(makers), total(gateways)]).toEqual([spend.usd, spend.usd]);
    expect(unusedGateways(gateways)).toEqual([]);
    expect(unusedGateways(gateways.filter((one) => one.of !== "vercel"))).toEqual(["vercel"]);
    expect(namedCosts(makers[0]!.sources, (one) => gatewayName(gatewayOf(one)))).toEqual([{ name: "Your own keys", usd: 2 }, { name: "OpenRouter", usd: 2 }, { name: "Not recorded", usd: 1 }]);
    expect(providerOf({ id: "cursor", kind: "harness", provider: null })).toBe("cursor");
    // What stands in front of the maker isn't the maker. A job's setting names none, so only your own key tells.
    expect(providerOf({ id: "fsd:openai/gpt-6-luna", kind: "model", provider: "openrouter" })).toBe("openai");
    const job = { id: "fsd:intent/utility", kind: "model" } as const;
    expect(["openrouter", "anthropic", null].map((provider) => providerOf({ ...job, provider }))).toEqual([null, "anthropic", null]);
    expect(modelName(job.id)).toBe("Workstation's utility model");
  });

  it("takes the comparisons out of what no teammate did, so neither counts twice nor tells which model wrote more", () => {
    const day = "2026-12-30";
    const records: DayUsage[] = [{ day, worker: "Ann", bySource: [model(DEAR, 7)] }, { day, worker: "", bySource: [via("openai", model(DEAR, 100, 10)), via("vercel", model(CHEAP, 50, 5))] }];
    const spent = [{ day, model: DEAR, input: 60, output: 6 }, { day, model: CHEAP, input: 50, output: 5 }];
    const of = (known: typeof spent) => withTries(records, spent, known).map((one) => [one.worker, one.bySource.map((source) => [source.source, source.inputTokens, source.outputTokens, source.provider])]);
    const rest = [ELSEWHERE, [[DEAR, 40, 4, "openai"]]];
    // Not judged yet: gone from the rest, and named nowhere.
    expect(of([])).toEqual([["Ann", [[DEAR, 7, 0, undefined]]], rest]);
    expect(of(spent).slice(1)).toEqual([rest, [TRIES, [[DEAR, 60, 6, "openai"], [CHEAP, 50, 5, "vercel"]]]]);
  });
});

describe("the month and the file", () => {
  it("reckons the month from the pace so far, and says nothing in its first three days", () => {
    expect(monthEnd(10, Date.UTC(2026, 11, 2, 23))).toBeNull();
    expect(monthEnd(10, Date.UTC(2026, 11, 11))).toBeCloseTo(31);
    expect(monthEnd(10, Date.UTC(2026, 11, 31, 23, 59, 59))).toBeCloseTo(10, 3);
  });
  it("writes a CSV whose words can't run as a formula or break a row", () => {
    expect(csvOf([["Task", "Cost"], ["=HYPERLINK(\"x\")", 0.5], ["a, b\nc", null], ["-1", -1]])).toBe('Task,Cost\r\n"\'=HYPERLINK(""x"")",0.5\r\n"a, b\nc",\r\n\'-1,-1\r\n');
  });
});

describe("a blind comparison", () => {
  it("calls an answer cheaper or pricier only by what the two cost on that job", () => {
    const [mine, theirs, same] = (["from", "to", "same"] as const).map((side) => shown(judged([side])).tries[0]!);
    expect(verdictLine(mine!, 0.02, 0.01)).toMatch(/^You preferred .*, which cost more\.$/);
    expect(verdictLine(theirs!, 0.02, 0.01)).toBe(`You preferred ${modelName(theirs!.to)}, which cost 50% less.`);
    // The model offered as cheaper wrote more and cost more, cost the same, or its cost isn't known.
    for (const [from, to] of [[0.01, 0.02], [0.01, 0.01], [null, 0.01], [0.01, null]] as const) {
      expect(verdictLine(mine!, from, to)).toBe(`You preferred ${modelName(mine!.from)}.`);
      expect(verdictLine(theirs!, from, to)).toBe(`You preferred ${modelName(theirs!.to)}.`);
      expect(verdictLine(same!, from, to)).toBe("You saw no difference.");
    }
  });

  it("keeps which model wrote which until there is a pick, and the first pick stands", () => {
    const ready = finish(begin(EMPTY, asked("t")), asked("t"), came, T0);
    const [before] = shown(ready).tries;
    expect(before).toMatchObject({ answers: ["Cheap words", "Dear words"], first: null, used: null });
    // The longer answer used more, so neither the day's total nor the record may tell the two apart.
    expect(shown(ready).spent).toEqual([]);
    expect(before).not.toHaveProperty("counted");
    expect(shown(apply(ready, { do: "pick", id: "t", pick: "same" })).spent).toEqual(ready.spent);
    const picked = apply(ready, { do: "pick", id: "t", pick: "first" });
    expect(pickedSide(shown(picked).tries[0]!)).toBe("to");
    expect(apply(picked, { do: "pick", id: "t", pick: "second" }).tries[0]!.pick).toBe("first");
    const other = apply(finish(begin(EMPTY, asked("t", "from")), asked("t"), came, T0), { do: "pick", id: "t", pick: "first" });
    expect(pickedSide(shown(other).tries[0]!)).toBe("from");
  });

  it("counts as held up when the cheaper one was picked or nobody could tell, and only for that move", () => {
    const { tries } = shown(judged(["to", "same", "from"]));
    expect(verdictOf(tries, "Ann", DEAR, CHEAP)).toEqual({ judged: 3, held: 2 });
    expect(verdictOf(tries, "Bo", DEAR, CHEAP).judged).toBe(0);
    expect(verdictOf(tries, "Ann", "x/mid", CHEAP).judged).toBe(0);
  });

  it("refuses a second while one runs, but not once that one was lost to a restart", () => {
    const running = begin(EMPTY, asked("t"));
    expect(() => begin(running, asked("u"))).toThrow(Refused);
    expect(() => apply(running, { do: "pick", id: "t", pick: "same" })).toThrow("aren't in yet");
    const later = T0 + LOST_AFTER + 1;
    expect(stateOf(running.tries[0]!, later)).toBe("failed");
    expect(begin(running, { ...asked("u"), at: later }).tries).toHaveLength(2);
    expect(() => begin(EMPTY, { ...asked("t"), job: "  " })).toThrow("what the job is");
  });

  it("counts what a try used, a failed one too, by day", () => {
    const failed = finish(begin(EMPTY, asked("t")), asked("t"), { ...came, answers: { from: "Words", to: null }, used: { from: { input: 10, output: 5 }, to: null }, why: "No key." }, T0);
    expect(failed.tries[0]).toMatchObject({ answers: null, failed: "GPT 6 Luna didn't answer. No key." });
    const both = finish(begin(failed, asked("u")), asked("u"), came, T0);
    expect(both.spent).toEqual([{ day: "2026-12-23", model: DEAR, input: 20, output: 10 }, { day: "2026-12-23", model: CHEAP, input: 10, output: 4 }]);
    expect(usageOver(withTries([], both.spent, both.spent), "week", T0 + 6 * 86_400_000, () => true)[0]!.bySource).toHaveLength(2);
    expect(usageOver(withTries([], both.spent, both.spent), "week", T0 + 7 * 86_400_000, () => true)).toEqual([]);
  });

  it("clears one in any state, and still counts what one stopped while running cost", () => {
    const stopped = apply(begin(EMPTY, asked("t")), { do: "drop", id: "t" });
    expect(stopped.tries).toEqual([]);
    const after = finish(stopped, asked("t"), came, T0);
    expect(after.tries).toEqual([]);
    expect(shown(after).spent.map((one) => one.input)).toEqual([10, 10]);
  });

  it("ends at once what a restart cut off, so the next can start, and leaves the rest alone", () => {
    const ready = finish(begin(EMPTY, asked("done")), asked("done"), came, T0);
    const running = begin(ready, asked("t"));
    expect(cutOff(running, "r")).toBe(running);
    const [done, lost] = cutOff(running, "another").tries;
    expect(done).toBe(running.tries[0]);
    expect(stateOf(lost!, T0)).toBe("failed");
    expect(begin(cutOff(running, "another"), asked("u")).tries).toHaveLength(3);
  });

  it("tells of a passed budget once a month, and again for another budget", () => {
    const now = apply(EMPTY, { do: "budget", usd: 20 });
    expect([overUnseen(now, 20, T0), overUnseen(now, 21, T0), overUnseen(EMPTY, 21, T0), overUnseen(now, null, T0)]).toEqual([false, true, false, false]);
    const told = apply(now, { do: "told", month: "2026-12" });
    expect([overUnseen(told, 99, T0), overUnseen(told, 99, Date.UTC(2027, 0, 5))]).toEqual([false, true]);
    expect(overUnseen(apply(told, { do: "budget", usd: 30 }), 99, T0)).toBe(true);
  });

  it("drops the oldest past the limit, never one still waiting for a pick", () => {
    let now = finish(begin(EMPTY, asked("waiting")), asked("waiting"), came, T0);
    for (let i = 0; i < MOST_TRIES + 3; i += 1) now = apply(finish(begin(now, asked(`t${i}`)), asked(`t${i}`), came, T0), { do: "pick", id: `t${i}`, pick: "same" });
    expect(now.tries).toHaveLength(MOST_TRIES);
    expect(now.tries[0]!.id).toBe("waiting");
    // All of them waiting: refused before any model is called, since the answers would have no place.
    const full = Array.from({ length: MOST_TRIES }, (_, i) => `w${i}`).reduce<Kept>((kept, id) => finish(begin(kept, asked(id)), asked(id), came, T0), EMPTY);
    expect(() => begin(full, asked("more"))).toThrow("Judge one first");
  });

  it("remembers where a teammate started over two moves, and keeps the way back when the second fails", () => {
    const once = apply(EMPTY, { do: "switched", change: { worker: "Ann", from: DEAR, to: "x/mid" } });
    const [entry] = apply(once, { do: "switched", change: { worker: "Ann", from: "x/mid", to: CHEAP } }).switches;
    expect(entry!.from).toBe(DEAR);
    // Made or not, she runs on one of the two and can go back.
    expect([CHEAP, "x/mid", DEAR, "x/almost"].map((model) => inForce(entry!, model))).toEqual([true, true, false, false]);
    // Moved by hand to another model since: that is where she starts now.
    expect(apply(once, { do: "switched", change: { worker: "Ann", from: "x/almost", to: CHEAP } }).switches).toEqual([{ worker: "Ann", from: "x/almost", to: [CHEAP] }]);
  });

  it("forgets only the switch that was undone, not one another window made since", () => {
    const first = apply(EMPTY, { do: "switched", change: { worker: "Ann", from: DEAR, to: "x/mid" } });
    const [undone] = first.switches;
    expect(apply(first, { do: "unswitched", undone: undone! }).switches).toEqual([]);
    const second = apply(first, { do: "switched", change: { worker: "Ann", from: DEAR, to: CHEAP } });
    expect(apply(second, { do: "unswitched", undone: undone! }).switches).toEqual(second.switches);
  });
});

/** Models that answer by their id, and count tokens. `broken` throws. */
export function models(broken: ReadonlySet<string> = new Set()) {
  const calls: { model: string; text: string; tools: number }[] = [];
  const resolver = ((id: string): GeneratorModel => {
    const generate: NonNullable<GeneratorModel["generateStep"]> = async (options) => {
      const text = options.messages.map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
      calls.push({ model: id, text, tools: options.tools?.length ?? 0 });
      if (broken.has(id)) throw new Error("That model is asleep.");
      const blind = text.includes("no tools or files here");
      return { text: blind ? `Written by ${id === DEAR ? "the first" : "the other"}` : (options.tools ?? []).length === 0 ? '{"items":[]}' : "Done.", finishReason: "stop", usage: { promptTokens: 1000, completionTokens: 100, totalTokens: 1100 } } as never;
    };
    return { modelId: id, generate, generateStep: generate } as GeneratorModel;
  }) as unknown as ModelResolver;
  return { calls, resolver: Object.assign(resolver, { resolveId: (id: string) => id }) as ModelResolver };
}

const view = async <T,>(app: OpenedPlugin, flow: string, which: string, input: object = {}, user?: string) => (await app.client(user).view(viewRef(flow, which), input as never)).value as T;
const record = (app: OpenedPlugin, user?: string) => view<Shown>(app, SLUG, "show", {}, user);
let sent = 0;
const run = async (app: OpenedPlugin, action: string, input: object) => {
  const request = await app.client().flow(SLUG).send(action, input as never, { sessionId: `s${(sent += 1)}` });
  return (await request.result()) as { status: string; output: { shown: Shown; refused?: string } };
};
const edit = (app: OpenedPlugin, one: Edit) => run(app, "edit", { edit: one });
const attempt = (id: string) => ({ id, worker: WRITER, name: "Writer", job: "Write a note.", from: DEAR, to: CHEAP, instructions: "You write." });

describe("budget-keeper plugin", () => {
  it("is packed as committed", async () => {
    const { files, committed, built } = await packExample(SLUG);
    expect(built).toEqual(committed);
    expect(files).toContain("icon.svg");
    expect(files).not.toContain("screenshot.png");
    expect(files).toContain("workforce/teams/budget-keeper/workers/books/WORKER.md");
  });

  it("adds one page that builds, with a tab that counts", async () => {
    const app = await openPlugin(SLUG);
    const page = (await app.fills("pages")).find((fill) => fill.key === SLUG);
    expect(page).toMatchObject({ title: "Budget Keeper", fields: { icon: "wallet", waiting: "budget-keeper/waiting" } });
    expect(page?.error).toBeUndefined();
    expect(page?.url).toBeTruthy();
  });

  it("reads usage Workstation recorded, in the shape the rules take", async () => {
    const { resolver } = models();
    const app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: WRITER });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    await vi.waitFor(async () => expect((await view<{ workers: Usage[] }>(app, "workforce-roster", "workerUsage", { days: 7 })).workers).toHaveLength(1));
    const { workers } = await view<{ workers: Usage[] }>(app, "workforce-roster", "workerUsage", { days: 7 });
    const spend = spendOf(workers, pricesOf({}, LISTED));
    expect(spend.unpriced).toEqual([]);
    const tokens = workers[0]!.bySource[0]!;
    expect(tokens.inputTokens).toBeGreaterThan(0);
    expect(spend.usd).toBeCloseTo((tokens.inputTokens * 0.1 + tokens.outputTokens * 0.5) / 1e6);
  });

  it("counts a passed budget on its tab until it was seen, and never for another user", async () => {
    const app = await openPlugin(SLUG, { model: models().resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: WRITER });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    await edit(app, { do: "budget", usd: 1_000 });
    // The days the plugin reads are the ones Workstation sums.
    const summed = (await view<{ workers: Usage[] }>(app, "workforce-roster", "workerUsage", { days: 1 })).workers;
    const { days } = await view<{ days: DayUsage[] }>(app, SLUG, "days", { days: 1 });
    const mine = usageOver(days, "today", Date.now(), () => true).filter((one) => one.worker !== ELSEWHERE);
    expect(mine.map(({ worker, bySource }) => [worker, bySource])).toEqual(summed.map(({ worker, bySource }) => [worker, bySource]));
    expect(mine).toHaveLength(1);
    // No screen needs a key, not even its end.
    expect(JSON.stringify(days)).not.toContain('"key"');
    expect(await view(app, SLUG, "waiting")).toBe(0);
    await edit(app, { do: "price", model: CHEAP, price: [10_000, 10_000] });
    await edit(app, { do: "budget", usd: 1 });
    expect(await view(app, SLUG, "waiting")).toBe(1);
    expect(await view(app, SLUG, "waiting", {}, "bob")).toBe(0);
    expect((await view<{ days: DayUsage[] }>(app, SLUG, "days", { days: 1 }, "bob")).days).toEqual([]);
    await edit(app, { do: "told", month: new Date().toISOString().slice(0, 7) });
    expect(await view(app, SLUG, "waiting")).toBe(0);
  });

  it("claims no spend for a model that never says what it used", async () => {
    // This model answers and calls a tool, and reports no tokens.
    const { resolver, calls } = scriptedModel([callTool("listTasks", {}), say("Hello.")]);
    const app = await openPlugin(SLUG, { model: resolver });
    const workforce = createWorkforceClient(app.client());
    const session = await workforce.ensureWorkerSession({ worker: WRITER });
    const { requestId } = await workforce.send(session.id, "Hi");
    await app.client().flow(session.flowId ?? session.flowKind).request(requestId).result();
    expect(calls).toHaveLength(2);
    const { workers } = await view<{ workers: Usage[] }>(app, "workforce-roster", "workerUsage", { days: 7 });
    const spend = spendOf(workers, pricesOf({}, LISTED));
    expect(spend.tokens).toBe(0);
    expect(headline(spend, name)).toBe("Nothing spent yet");
  });

  it("puts one job to both models, tells nobody which is which before the pick, and keeps it all over a restart", async () => {
    const { resolver, calls } = models();
    let app = await openPlugin(SLUG, { model: resolver });
    const { status, output } = await run(app, "try", attempt("t1"));
    expect(status).toBe("completed");
    expect(calls.map((call) => call.model).sort()).toEqual([CHEAP, DEAR]);
    expect(calls.every((call) => call.text.includes("You write.") && call.text.includes("Write a note.") && call.tools === 0)).toBe(true);

    const [ready] = output.shown.tries;
    expect([...ready!.answers!].sort()).toEqual(["Written by the first", "Written by the other"]);
    expect(ready).toMatchObject({ first: null, used: null });
    expect(output.shown.spent).toEqual([]);
    // Workstation counted both calls. Until the pick, no line here gives them away.
    const usedToday = async () => (await view<{ days: DayUsage[] }>(app, SLUG, "days", { days: 1 })).days;
    await vi.waitFor(async () => expect(JSON.stringify(await view(app, "workforce-roster", "workerUsage", { days: 1 }))).toContain("2000"));
    expect(await usedToday()).toEqual([]);

    app = await app.restart();
    const cheapFirst = (await record(app)).tries[0]!.answers![0] === "Written by the other";
    const picked = (await edit(app, { do: "pick", id: "t1", pick: cheapFirst ? "first" : "second" })).output.shown;
    expect(picked.spent).toEqual(expect.arrayContaining([expect.objectContaining({ model: DEAR, input: 1000, output: 100 }), expect.objectContaining({ model: CHEAP, input: 1000, output: 100 })]));
    expect((await usedToday()).map((one) => [one.worker, one.bySource.map((source) => source.inputTokens)])).toEqual([[TRIES, [1000, 1000]]]);
    expect(picked.tries[0]!.first).toBe(cheapFirst ? "to" : "from");
    expect(verdictOf(picked.tries, WRITER, DEAR, CHEAP)).toEqual({ judged: 1, held: 1 });
    expect((await record(app, "bob")).tries).toEqual([]);
  });

  it("runs no model the server doesn't allow, whoever asks and whatever price they typed", async () => {
    const { resolver, calls } = models();
    const app = await openPlugin(SLUG, { model: resolver });
    await edit(app, { do: "price", model: UNKNOWN, price: [1, 1] });
    const PRO = "openai/gpt-5.5-pro"; // Listed, at $180 written.
    for (const pair of [{ to: UNKNOWN }, { from: UNKNOWN }, { from: PRO }, { to: `openrouter:${PRO}` }, { to: "intent/chat" }]) {
      expect((await run(app, "try", { ...attempt("t1"), ...pair })).output.refused, JSON.stringify(pair)).toBe("Budget Keeper can't compare these two models.");
    }
    expect(calls).toEqual([]);
    expect((await record(app)).tries).toEqual([]);
  });

  it("says which model didn't answer, and still counts what the other used", async () => {
    const app = await openPlugin(SLUG, { model: models(new Set([CHEAP])).resolver });
    const { status, output } = await run(app, "try", attempt("t1"));
    expect(status).toBe("completed");
    expect(output.shown.tries[0]).toMatchObject({ answers: null, failed: "GPT 6 Luna didn't answer. That model is asleep." });
    expect(output.shown.spent).toEqual([expect.objectContaining({ model: DEAR, input: 1000 })]);
  });

  it("answers a refused change in words and changes nothing", async () => {
    const app = await openPlugin(SLUG);
    await edit(app, { do: "budget", usd: 20 });
    const before = await record(app);
    expect((await edit(app, { do: "budget", usd: -1 })).output.refused).toBe("A budget is an amount above $0, up to $1,000,000.");
    expect((await run(app, "try", { ...attempt("t"), job: " " })).output.refused).toBe("Say what the job is first.");
    expect(await record(app)).toEqual(before);
  });

  it("keeps fetched prices, and the old ones when the list can't be read", async () => {
    const app = await openPlugin(SLUG);
    const kept = () => view<{ list: unknown }>(app, SLUG, "prices");
    const real = globalThis.fetch;
    try {
      globalThis.fetch = (async () => Response.json({ data: [{ id: DEAR, type: "language", pricing: { input: "0.000003", output: "0.00001" } }] })) as typeof fetch;
      expect((await run(app, "refresh", {})).status).toBe("completed");
      expect(await kept()).toMatchObject({ list: { prices: { [DEAR]: [3, 10] } } });
      globalThis.fetch = (async () => new Response("no", { status: 503 })) as typeof fetch;
      expect((await run(app, "refresh", {})).status).toBe("failed");
      expect(await kept()).toMatchObject({ list: { prices: { [DEAR]: [3, 10] } } });
    } finally {
      globalThis.fetch = real;
    }
  });
});

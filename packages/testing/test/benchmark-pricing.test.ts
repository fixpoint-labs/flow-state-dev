import { describe, expect, it } from "vitest";
import { findModelEntry, modelPricingEstimator } from "@flow-state-dev/core";
import { estimateCostUsd, sumCostFromItems } from "../src/eval/cost";

describe("estimateCostUsd", () => {
  it("prices a known cheap-paid model from token usage", () => {
    // gpt-5.4-mini: $0.2/1M input, $0.8/1M output.
    const cost = estimateCostUsd("openai/gpt-5.4-mini", {
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
      totalTokens: 2_000_000
    });
    expect(cost).toBeCloseTo(0.2 + 0.8, 6);
  });

  it("prices Claude Sonnet 4.6 above Haiku (the cross-model cost gap)", () => {
    const usage = {
      promptTokens: 1_000_000,
      completionTokens: 1_000_000,
      totalTokens: 2_000_000,
    };
    // claude-sonnet-4-6: $3/1M input, $15/1M output.
    const sonnet = estimateCostUsd("anthropic/claude-sonnet-4-6", usage);
    expect(sonnet).toBeCloseTo(3.0 + 15.0, 6);
    // The expensive baseline must price strictly above the cheap executor for the
    // same usage — the gap is what makes "cheap-orchestrated vs expensive-single"
    // a real question rather than a free lunch.
    const haiku = estimateCostUsd("anthropic/claude-haiku-4-5", usage);
    expect(sonnet).toBeGreaterThan(haiku);
  });

  it("prices every current-generation tier, so a maxCostUsd budget can trip on any of them", () => {
    const usage = { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 };
    // An unpriced model estimates to 0 and never trips the budget, so the top
    // tier (the expensive one a budget exists for) must be priced too.
    expect(estimateCostUsd("openai/gpt-6-astra", usage)).toBeCloseTo(10.0 + 50.0, 6);
    expect(estimateCostUsd("anthropic/claude-opus-5-5", usage)).toBeCloseTo(4.0 + 20.0, 6);
    expect(estimateCostUsd("vercel:anthropic/claude-opus-5.5", usage)).toBeCloseTo(4.0 + 20.0, 6);
    expect(estimateCostUsd("openai/gpt-6.1-sol", usage)).toBeCloseTo(2.0 + 10.0, 6);
    expect(estimateCostUsd("openai/gpt-6-luna", usage)).toBeCloseTo(0.1 + 0.5, 6);
  });

  it("prices every model core's table prices, at core's rates", () => {
    // One price table: a model core prices for a run's cost is priced for a benchmark budget too.
    const usage = { promptTokens: 1_000_000, completionTokens: 1_000_000, totalTokens: 2_000_000 };
    const pricing = findModelEntry("google/gemini-3.1-pro")?.pricing;
    expect(pricing).toBeDefined();
    expect(estimateCostUsd("google/gemini-3.1-pro", usage)).toBeCloseTo(pricing!.promptPer1M + pricing!.completionPer1M, 6);
  });

  it("returns 0 for an unknown model without throwing", () => {
    expect(
      estimateCostUsd("some/unknown-model", {
        promptTokens: 1000,
        completionTokens: 1000,
        totalTokens: 2000
      })
    ).toBe(0);
  });

  it("prices cached prompt tokens at cache rates, as core's estimator does", () => {
    // A cache-heavy turn: 800k of the 1M prompt tokens are cache reads. Billing
    // them at the full prompt rate overstates the run's cost about fourfold,
    // which would trip a maxCostUsd budget on spend that never happened.
    const usage = {
      promptTokens: 1_000_000,
      completionTokens: 0,
      totalTokens: 1_000_000,
      cacheReadInputTokens: 800_000,
      cacheCreationInputTokens: 100_000,
    };
    const expected = modelPricingEstimator().estimate(
      { prompt: 1_000_000, completion: 0, total: 1_000_000, cacheReadTokens: 800_000, cacheCreationTokens: 100_000 },
      "anthropic/claude-opus-5-5"
    );
    const cost = estimateCostUsd("anthropic/claude-opus-5-5", usage);
    expect(cost).toBeCloseTo(expected, 9);
    // The old flat formula priced every prompt token at $4/1M.
    expect(cost).not.toBeCloseTo(4.0, 6);
  });

  it("sums block_trace cache tokens at cache rates", () => {
    const items = [
      {
        type: "block_trace",
        modelUsage: {
          model: "anthropic/claude-opus-5-5",
          promptTokens: 1_000_000,
          completionTokens: 0,
          totalTokens: 1_000_000,
          cacheReadTokens: 800_000,
          cacheCreationTokens: 100_000,
        },
      },
    ];
    const expected = modelPricingEstimator().estimate(
      { prompt: 1_000_000, completion: 0, total: 1_000_000, cacheReadTokens: 800_000, cacheCreationTokens: 100_000 },
      "anthropic/claude-opus-5-5"
    );
    expect(sumCostFromItems(items)).toBeCloseTo(expected, 9);
    expect(sumCostFromItems(items)).not.toBeCloseTo(4.0, 6);
  });

  it("returns 0 when usage is absent", () => {
    expect(estimateCostUsd("openai/gpt-5.4-mini", undefined)).toBe(0);
  });
});

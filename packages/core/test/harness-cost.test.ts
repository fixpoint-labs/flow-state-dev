/**
 * `estimateHarnessCost`: a harness run's price from core's model table. A run
 * nobody can price is `null` — absent, never zero — because `0` reads as "this
 * was free" where the truth is "nobody knows".
 */
import { describe, expect, it } from "vitest";
import { estimateHarnessCost } from "../src/harness";
import { modelPricingEstimator } from "../src/adapters/model-lookup";

const USAGE = { prompt: 1_000_000, completion: 100_000, total: 1_100_000, cacheReadTokens: 0, cacheCreationTokens: 0 };

describe("estimateHarnessCost", () => {
  it("prices a known model with the table's estimator, as an estimate", () => {
    expect(estimateHarnessCost(USAGE, "gpt-5.4")).toEqual({
      usd: modelPricingEstimator().estimate(USAGE, "gpt-5.4"),
      basis: "estimated",
    });
    expect(estimateHarnessCost(USAGE, "gpt-5.4")!.usd).toBeGreaterThan(0);
  });

  it("is null, not zero, with no usage, no model, or a model the table cannot price", () => {
    expect(estimateHarnessCost(null, "gpt-5.4")).toBeNull();
    expect(estimateHarnessCost(USAGE, undefined)).toBeNull();
    expect(estimateHarnessCost(USAGE, "")).toBeNull();
    // `claude` has a row with no pricing; the estimator alone would say 0.
    expect(modelPricingEstimator().estimate(USAGE, "claude-unknown")).toBe(0);
    expect(estimateHarnessCost(USAGE, "claude-unknown")).toBeNull();
    expect(estimateHarnessCost(USAGE, "no-such-model")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import {
  createEstimateTokenCounter,
  DEFAULT_MODEL_LOOKUP,
  findModelEntry,
  modelPricingEstimator
} from "../src";

describe("model lookup", () => {
  it("prefers the first keyword match", () => {
    const entry = findModelEntry("anthropic/claude-sonnet-4-5-20250514", DEFAULT_MODEL_LOOKUP);
    expect(entry?.keyword).toBe("claude-sonnet-4-5");
  });


  it("matches GPT-5 variants before the family fallback", () => {
    const mini = findModelEntry("openai/gpt-5.4-mini-2026-01-15", DEFAULT_MODEL_LOOKUP);
    const nano = findModelEntry("openai/gpt-5.4-nano", DEFAULT_MODEL_LOOKUP);
    const base = findModelEntry("openai/gpt-5.4", DEFAULT_MODEL_LOOKUP);

    expect(mini?.keyword).toBe("gpt-5.4-mini");
    expect(nano?.keyword).toBe("gpt-5.4-nano");
    expect(base?.keyword).toBe("gpt-5.4");
  });


  it("matches Gemini 3 variants before generic Gemini fallback", () => {
    const pro = findModelEntry("google/gemini-3.1-pro", DEFAULT_MODEL_LOOKUP);
    const flash = findModelEntry("google/gemini-3-flash", DEFAULT_MODEL_LOOKUP);
    const family = findModelEntry("google/gemini-3", DEFAULT_MODEL_LOOKUP);

    expect(pro?.keyword).toBe("gemini-3.1-pro");
    expect(flash?.keyword).toBe("gemini-3-flash");
    expect(family?.keyword).toBe("gemini");
  });

  it("prices a Haiku or Sonnet id with no version at the family's rate, not as unpriced", () => {
    // An unpriced model estimates to 0, so a cost budget never trips on it.
    const usage = { prompt: 1_000_000, completion: 1_000_000, total: 2_000_000, cacheReadTokens: 0, cacheCreationTokens: 0 };
    const estimator = modelPricingEstimator();
    expect(findModelEntry("anthropic/claude-haiku-latest")?.keyword).toBe("claude-haiku");
    expect(estimator.estimate(usage, "anthropic/claude-haiku-latest")).toBeCloseTo(0.8 + 4.0, 6);
    expect(findModelEntry("anthropic/claude-sonnet-latest")?.keyword).toBe("claude-sonnet");
    expect(estimator.estimate(usage, "anthropic/claude-sonnet-latest")).toBeCloseTo(3.0 + 15.0, 6);
  });

  it("estimates counts using model-specific ratios", async () => {
    const counter = createEstimateTokenCounter();
    const estimated = await counter.count("12345678", "openai/gpt-5-mini");
    expect(estimated).toBe(3);
  });

  it("accounts for cache token pricing", () => {
    const estimator = modelPricingEstimator();
    const usd = estimator.estimate(
      {
        prompt: 1000,
        completion: 500,
        total: 1500,
        cacheReadTokens: 400,
        cacheCreationTokens: 200
      },
      "anthropic/claude-sonnet-4-5"
    );

    expect(usd).toBeGreaterThan(0);
    expect(Number(usd.toFixed(6))).toBeCloseTo(0.00957, 5);
  });

  it("prices 5.5 cache reads at 5% of input, not the 10% fallback, in both spellings", () => {
    // Opus 5.5 and Sonnet 5.5 read cache at 5% of input; the 10% default
    // would overstate every cached prompt's cost twofold.
    const estimator = modelPricingEstimator();
    const allCacheRead = { prompt: 1_000_000, completion: 0, total: 1_000_000, cacheReadTokens: 1_000_000, cacheCreationTokens: 0 };
    for (const id of ["anthropic/claude-sonnet-5-5", "vercel:anthropic/claude-sonnet-5.5"]) {
      expect(estimator.estimate(allCacheRead, id), id).toBeCloseTo(0.1, 6);
    }
    for (const id of ["anthropic/claude-opus-5-5", "vercel:anthropic/claude-opus-5.5"]) {
      expect(estimator.estimate(allCacheRead, id), id).toBeCloseTo(0.2, 6);
    }
  });
});

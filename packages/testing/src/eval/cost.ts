/**
 * Token-cost estimation shared by the LLM-judge scorer and the benchmark engine.
 *
 * Lives at the eval layer (not under `benchmark/`) so `analyzerScorer` can report
 * the cost of a judge call without the benchmark engine importing the eval scorer
 * and the scorer importing the benchmark engine — i.e. no import cycle.
 *
 * Prices come from core's `modelPricingEstimator`, the one estimator every cost
 * figure in the framework reads: prompt and completion at their rates, cached
 * prompt tokens at the cache read and cache write rates. This keeps a running
 * estimate so a `maxCostUsd` budget guard can trip. Unknown models estimate to
 * 0 rather than throwing, so an unpriced model never blocks a run.
 */
import { findModelEntry, modelPricingEstimator } from "@flow-state-dev/core";
import type { GeneratorModelUsage } from "@flow-state-dev/core/types";

const estimator = modelPricingEstimator();

/**
 * Whether core's model table prices a model id. Used to warn when a cost
 * budget is set but a model's spend would estimate to 0 (and so never trip the
 * budget).
 */
export function isModelPriced(modelId: string): boolean {
  return findModelEntry(modelId)?.pricing !== undefined;
}

/**
 * Estimates the USD cost of one generation from its token usage with core's
 * `modelPricingEstimator`, so cache reads and writes are priced at cache rates.
 * Absent cache counts read as 0. Returns 0 for unpriced models or when usage
 * is absent — never throws.
 */
export function estimateCostUsd(
  modelId: string,
  usage: GeneratorModelUsage | undefined
): number {
  if (usage === undefined) {
    return 0;
  }

  return estimator.estimate(
    {
      prompt: usage.promptTokens,
      completion: usage.completionTokens,
      total: usage.totalTokens,
      cacheReadTokens: usage.cacheReadInputTokens ?? 0,
      cacheCreationTokens: usage.cacheCreationInputTokens ?? 0,
    },
    modelId
  );
}

/**
 * Best-effort cost estimate for a run: sums `modelUsage` across the emitted
 * `block_trace` items, cache tokens included. Returns 0 when trace
 * observability is off (no `modelUsage` present), keeping cost a non-blocking
 * estimate.
 */
export function sumCostFromItems(items: readonly unknown[]): number {
  let total = 0;
  for (const item of items) {
    const trace = item as {
      type?: string;
      modelUsage?: {
        model: string;
        promptTokens: number;
        completionTokens: number;
        totalTokens: number;
        cacheReadTokens?: number;
        cacheCreationTokens?: number;
      };
    };
    if (trace.type === "block_trace" && trace.modelUsage !== undefined) {
      const usage = trace.modelUsage;
      total += estimateCostUsd(usage.model, {
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        totalTokens: usage.totalTokens,
        cacheReadInputTokens: usage.cacheReadTokens,
        cacheCreationInputTokens: usage.cacheCreationTokens,
      });
    }
  }
  return total;
}

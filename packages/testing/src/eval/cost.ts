/**
 * Token-cost estimation shared by the LLM-judge scorer and the benchmark engine.
 *
 * Lives at the eval layer (not under `benchmark/`) so `analyzerScorer` can report
 * the cost of a judge call without the benchmark engine importing the eval scorer
 * and the scorer importing the benchmark engine — i.e. no import cycle.
 *
 * Prices come from core's model table (`findModelEntry`), the one every cost
 * estimate in the framework reads; this keeps a running estimate so a
 * `maxCostUsd` budget guard can trip. Unknown models estimate to 0 rather than
 * throwing, so an unpriced model never blocks a run.
 */
import { findModelEntry } from "@flow-state-dev/core";
import type { GeneratorModelUsage } from "@flow-state-dev/core/types";

/**
 * Whether core's model table prices a model id. Used to warn when a cost
 * budget is set but a model's spend would estimate to 0 (and so never trip the
 * budget).
 */
export function isModelPriced(modelId: string): boolean {
  return findModelEntry(modelId)?.pricing !== undefined;
}

/**
 * Estimates the USD cost of one generation from its token usage, at core's
 * prompt and completion rates. Returns 0 for unpriced models or when usage is
 * absent — never throws.
 */
export function estimateCostUsd(
  modelId: string,
  usage: GeneratorModelUsage | undefined
): number {
  const pricing = findModelEntry(modelId)?.pricing;
  if (usage === undefined || pricing === undefined) {
    return 0;
  }

  return (
    (usage.promptTokens / 1_000_000) * pricing.promptPer1M +
    (usage.completionTokens / 1_000_000) * pricing.completionPer1M
  );
}

/**
 * Best-effort cost estimate for a run: sums `modelUsage` across the emitted
 * `block_trace` items. Returns 0 when trace observability is off (no
 * `modelUsage` present), keeping cost a non-blocking estimate.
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
      };
    };
    if (trace.type === "block_trace" && trace.modelUsage !== undefined) {
      total += estimateCostUsd(trace.modelUsage.model, trace.modelUsage);
    }
  }
  return total;
}

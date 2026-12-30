/**
 * What a Codex run cost — an ESTIMATE, always, and absent rather than zero when
 * it cannot be derived.
 *
 * Codex reports tokens and no price, so unlike the Claude Code adapter (whose
 * SDK gives a number) this package derives one from the framework's single
 * model price table. Three things must all be present, and any absence is
 * `null`:
 *
 * - **A configured model.** Codex's wire never names the model that ran (POC,
 *   confirmed on 0.152.1), so a run left on Codex's default has nothing to
 *   price against. The block's `model` (or `thread.model`) is the only source.
 * - **A row for it in core's table.** A Codex model the table has not learned
 *   yet shows no cost until one patch release teaches it — which corrects every
 *   adapter at once, rather than each keeping its own prices.
 * - **Usage on the wire.** No `turn.completed`, no tokens, no number.
 *
 * `basis` is therefore always `"estimated"`: a report can never show a
 * precision the harness never gave.
 */
import { estimateHarnessCost, type HarnessRunCost } from "@flow-state-dev/core/harness";
import type { CodexRunUsage } from "./types";

/**
 * Price one run's usage, or return `null`.
 *
 * Core's `estimateHarnessCost` makes the presence decision ("absent, never
 * zero") and does the arithmetic from the one model table, so the cache-rate
 * fallback is never forked away from every other caller of it.
 *
 * The mapping into the estimator's vocabulary is where Codex's usage semantics
 * live: `input_tokens` INCLUDES the cached ones, so the regular prompt is the
 * difference (the estimator subtracts them the same way); cache WRITES are not
 * billed by OpenAI, so they are passed as zero and ride the handle's extension
 * raw for anyone who wants to price them differently; and reasoning tokens are
 * a subset of the output, so they are not added again.
 */
export function estimateCodexCost(
  usage: CodexRunUsage | null,
  model: string | undefined,
): HarnessRunCost | null {
  return estimateHarnessCost(
    usage === null
      ? null
      : {
          prompt: usage.inputTokens,
          completion: usage.outputTokens,
          total: usage.inputTokens + usage.outputTokens,
          cacheReadTokens: usage.cachedInputTokens,
          cacheCreationTokens: 0,
        },
    model,
  );
}

---
"@flow-state-dev/core": patch
"@flow-state-dev/testing": patch
---

One model price table (FIX-3099).

- **Core prices a Haiku or Sonnet id with no known version.** `DEFAULT_MODEL_LOOKUP` gains `claude-haiku` and `claude-sonnet` rows after the versioned ones, at the 4.x rates ($0.8/$4 and $3/$15 per 1M tokens). An id such as `anthropic/claude-sonnet-latest` was unpriced and estimated to $0; it now has a cost.
- **`estimateCostUsd` from `@flow-state-dev/testing/benchmark` reads core's table.** The benchmark and the LLM-judge scorer kept a shorter price table of their own. They now price every model core prices, at core's prompt and completion rates, so a `maxCostUsd` budget trips on models it used to count as free (Gemini, GPT-5, Claude Opus 4 and others).

---
"@flow-state-dev/testing": patch
---

Benchmark and eval cost estimates (`estimateCostUsd`, a benchmark's `costUsd` and its `maxCostUsd` budget, the LLM judge's `costUsd`) now price cached prompt tokens at the model's cache read and cache write rates, so they read lower on cache-heavy runs (FIX-3117).

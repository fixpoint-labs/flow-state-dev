---
"@flow-state-dev/testing": patch
---

`runBenchmark` holds subjects to their model the way `fsdev --model` does (FIX-3099).

- **An evaluator in a benchmark subject resolves its own model string.** The benchmark forced generators onto the subject's model with a resolver of its own that had no evaluation hook, so an evaluator whose `model` is a string refused to run. It now uses the same forcing as `fsdev --model`: generators run on the subject's model, and evaluator model strings go to the default resolver's evaluation hook unchanged.

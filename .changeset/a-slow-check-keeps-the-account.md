---
"@flow-state-dev/core": patch
---

An evaluator that runs past its time limit no longer moves every other call off its account for five minutes (FIX-3430). Only the evaluator's own model is passed over there.

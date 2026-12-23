---
"@flow-state-dev/workforce": patch
---

`defineAgentWorkerFlow({ workerFlow })` runs the agent's turn as a worker flow of another name, beside the built-in `agent`, with its own catalog and mixins. A worker file names it in `flow:`. A worker file can add a mixin to its flow but never drop one, so workers that must go without one the `agent` flow carries, such as memory, run on a flow of their own (FIX-3161).

---
"@flow-state-dev/workforce": patch
---

The workforce kit's agent flow keeps the `blocks/` folder's tools when `agent.catalog` is also set: the two are merged, and a name in both is refused at start, naming it (FIX-3153).

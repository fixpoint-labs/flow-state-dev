---
"@flow-state-dev/orchestration": patch
---

`cascadeEndedAt` is removed from `@flow-state-dev/orchestration/internal`: read `cascadeOwed.endedAt`, which is absent on a debt that names no ending time (FIX-3099).

---
"@flow-state-dev/harness-manager": minor
---

The harnesses kit has a `workerFlows` slot: a worker flow that runs a harness itself, such as a reviewer that reads another task's folder read-only, is built with the app's harnesses in hand (FIX-3296).

- **`harnesses.slots.workerFlows`** (keyed). Each entry is `({ harnesses, refusal }) => workerFlow(…)`: `harnesses` is the app's `Harness` values by id, and `refusal(id)` says why one can't run here now (`undefined` when it can), from the same readiness read the coder's filings use. The kit forwards each built entry to workforce's `workerFlows` beside `coder`. An entry named `coder` is refused when the app starts.
- **`HarnessesInHand`** and **`HarnessWorkerFlow`** are exported from `@flow-state-dev/harness-manager/kit` as types.

Docs: the harnesses kit's slot list gains `workerFlows`, with when to reach for it (a worker flow that must run a harness outside a coding task) and the entry's shape.

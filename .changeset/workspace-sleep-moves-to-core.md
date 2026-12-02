---
"@flow-state-dev/workspace": minor
---

`sleep` is no longer exported from `@flow-state-dev/workspace`; import it from `@flow-state-dev/core/helpers`, which takes the same `(ms, signal)` and also an option to reject on abort (FIX-PENDING).

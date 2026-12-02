---
"@flow-state-dev/workspace": minor
"@flow-state-dev/engine": minor
---

`sleep` is no longer exported from `@flow-state-dev/workspace`; import it from `@flow-state-dev/core/helpers`, which takes the same `(ms, signal)` and also an option to reject on abort (FIX-PENDING).

`abortableSleep` is no longer exported from `@flow-state-dev/engine/host`; use `sleep` from `@flow-state-dev/core/helpers`, which resolves on abort the same way (FIX-PENDING).

Docs: packages/core/README.md (name `SuspensionRejectedError` beside `ctx.suspend`: a reject, an expired gate or a cancel throws it, and `ctx.suspendForUser` catches it for you).

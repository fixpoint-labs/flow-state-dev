---
"@flow-state-dev/core": minor
---

Removes public options and helpers that did nothing or had no caller (FIX-PENDING).

- **`request.onStepErrored` is removed from `defineFlow`.** Nothing ever ran it. To see a step or side-chain failure, read the failed `block_trace` on the trace channel, or use `onErrored` / `onFinished` for terminal failures (FIX-PENDING).

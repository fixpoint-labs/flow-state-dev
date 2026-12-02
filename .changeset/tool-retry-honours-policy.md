---
"@flow-state-dev/core": patch
---

A tool retry under `tools.defaults.retry` now follows the same rules as a block's retry policy: a `FlowError` with `retryable: false` is not retried, the backoff is capped at 5 seconds unless `maxDelayMs` says otherwise, and an aborted request stops the retries (FIX-PENDING).

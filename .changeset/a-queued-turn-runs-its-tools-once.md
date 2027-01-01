---
"@flow-state-dev/bullmq": patch
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

The queue no longer runs a turn again once it called a tool (FIX-3476, FIX-3497). A job that failed with a retryable error ran the whole turn again from its start, up to `retry.attempts` times, so a tool that had finished ran again too. Such a job now fails at once, with the same error code and message, and goes to the dead-letter queue if there is one. A tool from `providerTools` counts too, from the moment it starts. A tool the provider runs itself counts only once its result came back, in a generator that shows its items. A turn that called no tool still gets its attempts. It applies to every retryable error, one you throw yourself included. A step that does its work outside a tool still runs again: guard it with `ctx.runOnce`.

Docs: reference/background-work.md (Retry and dead letter, the Retried and Not retried rows), build/background-jobs-bullmq.md (A retry while the client reconnects), reference/errors.md (Which errors are retried, the BullMQ row)

---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A turn whose provider refused every try now fails with the documented code: `rate_limit_error`, `timeout_error` or `provider_unavailable_error`, each `retryable` (FIX-3466). It was `execution_error`, not retryable, once the AI SDK had used up its own retries, which is how most rate limits and outages end a turn. A provider that can't be reached, or a connection lost mid-answer, is `provider_unavailable_error` too. A turn on the BullMQ queue that fails this way now gets the job's remaining attempts, unless it called a tool. An account out of budget is `execution_error`, not retryable, also where its 429 was called `rate_limit_error` before.

`isRetryableError` agrees with the rule a model list moves on by: an error with only a 408 or any 5xx status, a dropped connection or an unknown host is retryable, and an account out of budget is not, even when its 429 says so.

Docs: reference/errors.md (Models and tools), reference/models.md (What is retryable)

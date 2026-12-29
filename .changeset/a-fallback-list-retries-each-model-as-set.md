---
"@flow-state-dev/core": patch
---

In a fallback list (an intent, a generator's model array, or a model named while `routeOrder` is set, which is a list of its routes), `retryPolicy.maxAttemptsPerModel` is now the whole number of calls a failing model gets (FIX-3379). That holds on `generate` and on a stream before output, and mid-answer on the step-by-step path a generator drives. The AI SDK's own retries and the one mid-answer retry no longer run under the list's, so the default of 2 means 2 calls, not 6. A streamed retry clears the half answer first. The list's wait honours the provider's retry-after; one that asks for longer than `maxDelayMs` moves to the next model at once. A list of one model fails after `maxAttemptsPerModel` calls, so raise it if you relied on the hidden retries. A model that is not in a list keeps its retries as before.

Docs: reference/models.md (Fallback and retry, Lookups), reference/errors.md, reference/generators.md

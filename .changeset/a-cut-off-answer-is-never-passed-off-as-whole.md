---
"@flow-state-dev/core": patch
"@flow-state-dev/contracts": patch
"@flow-state-dev/engine": patch
---

A streamed reply the provider cut off (the AI SDK's finish reason `interrupted`: the stream ended with no completion signal) no longer completes as if it were whole (FIX-3436). A generator's step clears the half answer and asks once more; a fallback list applies its own retry rules; otherwise the turn fails with `provider_unavailable_error`, its message naming the cut-off. A reply that stopped at `maxTokens` or at the provider's content filter still completes, and its `message` item now carries `finishReason: "length"` or `"content-filter"`. The field is absent on a normal reply and never sent to a model.

A provider error reported while a reply streams is now classified by its cause: a 5xx or 529 is `provider_unavailable_error`, a 429 `rate_limit_error`, a timeout `timeout_error`, each retryable, where it was `execution_error`. A fallback list that failed on every model this way gets the same code.

Docs: reference/generators.md (A model call that fails partway; the `maxTokens` row), reference/items.md (the `message` item's `finishReason`), reference/errors.md

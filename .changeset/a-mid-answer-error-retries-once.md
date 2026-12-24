---
"@flow-state-dev/core": minor
"@flow-state-dev/client": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/fsdev": patch
---

A model call that fails partway through its answer with a retryable provider error (an overload, a 5xx, a 429) now starts that step again once, after about two seconds or the provider's `retry-after`, and the half answer is replaced rather than kept (FIX-3375). A fallback list that moves to its next model mid-answer replaces the half answer the same way. No step starts again once one of its tools has run. An error that is not retried now ends the call with an error that names the provider's message, instead of finishing normally with the half answer.

Readers see the replacement as a second `content.added` for the same part, which replaces its text: the client store, the stored request, text-to-speech (text not yet spoken is dropped) and `fsdev chat` all follow it, and `fsdev run` prints a `content_added` line.

Docs: concepts/when-something-fails.md, concepts/models.md (When a model fails), reference/models.md (Fallback and retry), reference/items.md

---
"@flow-state-dev/core": minor
---

An evaluator's model call now gives up after 4 minutes and fails the turn with a `timeout_error` that names the limit, instead of waiting on a provider that never answers. Set `timeout: { stepMs }` on an evaluator to change the limit, or `timeout: false` for none (FIX-861).

Docs: evaluators reference (Options: the `timeout` option and its default).

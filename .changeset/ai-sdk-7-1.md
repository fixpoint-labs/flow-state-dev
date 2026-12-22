---
"@flow-state-dev/core": patch
"@flow-state-dev/tools": patch
---

Core and tools now depend on AI SDK 7.1 (`ai@^7.1.16`), and the evaluator calls `experimental_decide` (FIX-3363).

- **AI SDK 7.1.** A retryable provider error that a stream reports before any output, such as an OpenAI overload event, is now retried under the call's `maxRetries`.
- **`EvaluationModel.supportedQuestionTypes` is `readonly string[]`.** A current TypeSafe AI decision model also lists `box` questions, and passing it as an evaluator's `model` failed to type-check. The evaluator still asks only choice, score and boolean questions, and `EvaluationQuestionType` now comes from `@flow-state-dev/core/types` only, not the package root.

Docs: none. The evaluator reference names no SDK call.

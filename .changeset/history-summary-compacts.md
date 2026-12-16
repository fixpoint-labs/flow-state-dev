---
"@flow-state-dev/core": minor
---

A conversation on `historySummary` keeps going past the model's context window, and can be compacted on request (FIX-2174).

- **`foldAt: { tokens }`** on `historySummary`. Once the summary and the turns after its mark pass the budget, counted with the flow's token counter (an estimate by default), the fold folds the oldest settled turns until about three quarters of it is left. The turn trigger is unchanged. Not the history read's `limit: { tokens }`, which drops turns instead of folding them.
- **`answering(answer)`** wraps the generator that answers: the fold runs beside the answer, so the answer no longer waits for a summary call. When the answer's first model call overflows the model's window, it waits for that fold, compacts every settled turn and answers once more with the same input. An overflow after a tool ran, or on the second run, fails the turn with `ContextLengthError`, so no tool runs twice. `.tap(fold)` keeps working, and keeps waiting.
- **`compact`** folds every settled turn now, a batch per summarize call (at most a quarter of `foldAt`, or of the window's turns without it), with optional `instructions` handed to the summarize block as `instructions` on its input. Run it as an action: `actions: { compact: { block: earlier.compact } }`. It returns the summary's public view. A turn still open stays pending.
- **Folds are counted by why they ran**: `foldsBy: { turns, tokens, overflow, manual }` in the summary resource, beside `folds`, and in its client view. A fold never deletes or rewrites a stored item.
- **`ContextLengthError` is exported from `@flow-state-dev/core`** and raised by the generator at the model call, so `.rescue([{ when: [ContextLengthError], ... }])` catches it inside a flow. Its `firstModelCall` says whether the overflow came before any step or tool ran. A model fallback list whose every model overflowed raises it too: an exhausted list's error is now an `AggregateError` that keeps each model's error. The engine no longer defines its own class; a failed request still reports `context_length_error`. The message pattern no longer reads a max-output-tokens setting error as an overflow, and now reads Anthropic's "prompt is too long".

Docs: reference/utility-blocks.md

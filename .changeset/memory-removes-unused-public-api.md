---
"@flow-state-dev/memory": minor
---

Removes unused public API (FIX-3099).

- **`MemoryProvider` and the `formatContext` alias are removed.** Nothing accepted the interface, and `formatContext` was the same function as `contextFormatter`. Use `memorySystem.contextFormatter` (FIX-3099).
- **The recall-strategy registry is removed.** `resolveStrategy`, `BuiltInStrategyName` and `ResolveStrategyOptions` are gone, and `tool.strategy` takes a `RetrievalStrategy` object only (the `'llm-filter'` name is no longer accepted). Omit it for the built-in, or pass `createLlmFilterStrategy({ model })` (FIX-3099).
- **`createLlmFilterStrategy`'s `exactPhrasePassThrough` is removed.** Nothing set it; the exact-phrase pass-through is always on (FIX-3099).
- **Unused memory tunables are removed.** `system()` no longer takes `consolidationModel`, `pruneModel` or `maxAssistantChars`, and `workingMemoryObserve` / `workingMemoryCapture` no longer take `maxExtractPerTurn`. Consolidation and prune run on `model`; `captureFromItems` keeps 500 characters of assistant text; the observer extracts up to 3 items a turn (FIX-3099).

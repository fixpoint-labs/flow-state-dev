---
"@flow-state-dev/memory": minor
---

Removes unused public API (FIX-PENDING).

- **`MemoryProvider` and the `formatContext` alias are removed.** Nothing accepted the interface, and `formatContext` was the same function as `contextFormatter`. Use `memorySystem.contextFormatter` (FIX-PENDING).

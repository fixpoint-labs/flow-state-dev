---
"@flow-state-dev/engine": minor
---

Removes unused public API (FIX-3099).

- **`ResponseEmitter.emitItemOneShot` is removed** from `@flow-state-dev/engine/host`. Its only caller was already gone. Emit with `emitItemAdded` and `emitItemDone` (FIX-3099).

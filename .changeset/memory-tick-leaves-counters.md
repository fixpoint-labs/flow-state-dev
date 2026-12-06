---
"@flow-state-dev/memory": patch
---

Memory capture's bookkeeping is steadier without semantic memory (FIX-3099).

- **The observer prompt leaves out a message with no text.** A message made only of file parts (a handler's `ctx.emit.message([{ type: "file", ... }])`) reached the `memory/observe` prompt as its serialized content parts, base64 data included. It is now left out.
- **Without semantic memory, `memory/tick` no longer resets the consolidation counters.** It reset `episodicWritesSinceLastConsolidation`, `evictedPersistentSinceLastConsolidation` and `lastConsolidationTurn` in the `memorySystem` session state, though nothing reads them when there is no semantic tier to consolidate into. They now keep counting, as the DevTool's resource view shows. A system that later turns semantic memory on for the same session starts with the counts carried, so its first consolidation can run at the first eligible turn. `memory/tick` declares only the `workingMemory` resource now.

---
"@flow-state-dev/workforce": patch
---

An edited standard worker now gets what its file grants (FIX-3007). Editing a standard worker (its model, say) makes the user's own copy of it. That copy used to keep the file's `capabilities:` and `tools:` as they stood at the edit, so a capability or tool added to the `WORKER.md` later never reached it. Now each turn reads the file's current grants under the copy's own: per capability for `capabilities:` (presets combine), and by name for `tools:`. A copy saved before this still gains what the file added since; a grant the file has since dropped stays on that copy until it is reset. A fork under a new id is unchanged: it keeps what it copied.

Docs: apps/docs/docs/catalog/workforce/index.md (where editing a standard worker makes your own copy: say its capabilities and tools follow the file, like its core instructions)

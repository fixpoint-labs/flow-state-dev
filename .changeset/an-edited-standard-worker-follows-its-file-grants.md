---
"@flow-state-dev/workforce": patch
---

An edited standard worker now gets what its file grants (FIX-3007). Editing a standard worker (its model, say) makes the user's own copy of it. That copy kept the file's `capabilities:` and `tools:` as they were at the edit, so a capability or tool added to the `WORKER.md` later never reached it. Now the copy uses the file's current `capabilities:` and `tools:` on every turn, like its core instructions. It gets a grant the file adds, and it loses a grant the file drops. This includes copies saved before this change.

- **Breaking for a direct call:** an edit to a standard worker that names `capabilities` or `tools` in `settings` or `settingsPatch` is refused, and nothing is written. To change what such a worker may call, fork it. A worker you hired still takes these edits.
- A fork under a new id is unchanged: it keeps what it copied.

Docs: apps/docs/docs/catalog/workforce/index.md (where editing a standard worker makes your own copy: say its capabilities and tools come from the file, like its core instructions, and that an edit can't change them)

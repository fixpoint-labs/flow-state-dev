---
"@flow-state-dev/workforce": patch
---

An edited standard worker now gets what its file grants (FIX-3007). Editing a standard worker (its model, say) makes the user's own copy of it. That copy kept the file's `capabilities:` and `tools:` as they were at the edit, so a capability or tool added to the `WORKER.md` later never reached it. Now the copy uses the file's current `capabilities:` and `tools:` on every turn, like its core instructions. It gets a grant the file adds, and it loses a grant the file drops. This includes copies saved before this change. The roster shows the same grants a turn uses.

- **Breaking for a direct call:** an edit to a standard worker that changes `capabilities` or `tools` in `settings` or `settingsPatch` is refused, and nothing is written. An edit that sends them back unchanged still works. To change what such a worker may call, fork it. A worker you hired still takes these edits, and so does a worker of your own that shares an id with a later standard worker.
- **Breaking: a hire from a conversation waits for the user's approval.** The `hire` tool (the `hireWorkers` capability) now asks the user before it writes, the way `fire` already did. The approval names the worker's id, flow and tools. A server without durable execution can't ask, so it refuses the hire. A turn the user's message started was not enough, because a page or file the worker read in that turn could ask for a hire.
- **An older copy no longer shows the file's text as the user's additional instructions.** Older copies stored the file's whole instructions. Once the file changed, that stored text was shown as additional instructions, and a turn read it after the core instructions a second time. Now stored text counts as the file's own when its first paragraph is the file's first paragraph and it is at least half the file's length. In that case the copy has no additions and the turn reads the core instructions once. A later save doesn't write it back.
- A fork under a new id is unchanged: it keeps what it copied.

Docs: apps/docs/docs/catalog/workforce/index.md (where editing a standard worker makes your own copy: say its capabilities and tools come from the file, like its core instructions, and that an edit can't change them; and where hiring from a conversation is described: say the user approves each hire, as they do each fire)

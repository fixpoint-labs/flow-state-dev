---
"@flow-state-dev/tools": patch
---

The bash tool no longer mounts collections it cannot project (FIX-3099). A read-through projected collection made the run fail before its first command, and a collection with a parameterized pattern (`notes/[id]/body`) was mounted at the folder before its first parameter while nothing written there was saved. Both are now skipped, as the Claude Code workspace already skipped them, and the bash capability's prompt no longer lists them. `createBashTool` warns, naming the collection.

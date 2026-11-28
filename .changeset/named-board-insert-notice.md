---
"@flow-state-dev/engine": patch
---

A task filed on another session's board through `ctx.resources.at({ session })` (FIX-2946) is now heard by that board's open views: its insert notice goes out on the named session's topic, as a row filed by that session's own run does. Before, it published nothing, and a view of that board saw the row only on its next read.

Docs: none; this is how a view of a board already behaves.

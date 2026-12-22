---
"@flow-state-dev/workspace": patch
---

A host place can delete a file with `remove(path)`, which refuses a path outside its folder or through a link as `read` and `write` do, and resolves `false` when nothing was there (FIX-3161).

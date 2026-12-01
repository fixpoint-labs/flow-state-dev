---
"@flow-state-dev/workspace": minor
---

`workspacesRoot(root)` returns the folder every scope's folder sits under, `root/.fsdev/workspaces` (FIX-3014). `scopeFolder` builds on it, and so does the bash run ledger, so a package that keeps its own records beside the scope folders reads the root from one place. No folder moves on disk.

Docs: packages/workspace/README.md names `workspacesRoot` beside `scopeFolder`.

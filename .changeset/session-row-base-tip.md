---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": minor
---

A session's worktree row now leaves out the base commits a turn merged in, as the turn's diff does (FIX-3015). `HarnessSessionWorkspace.recordCheckout` is handed the turn's `baseTip` when the host gave one, and `WorkspaceHost.recordCheckout` takes it as `baseTip` in place of a base name. A host that wires the session `recordCheckout` should forward it.

Docs: the harness-manager README's session workspace section and the workspace README's `recordCheckout` entry name the new `baseTip` field.

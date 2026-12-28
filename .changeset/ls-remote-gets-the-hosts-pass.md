---
"@flow-state-dev/workspace": patch
---

`localWorkspaceHost`'s `baseTip` now asks the remote for its default branch with the names in `remotes.pass`, as the host's other remote calls do (FIX-3400). A credential helper that needed one of them failed there, so a run started from `HEAD` had no base tip.

---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workstation": patch
---

A pull request that merged or closed while its close never reached its run session no longer reads open for good (FIX-3442). The `harnesses` flow has a `refreshPullRequests` action: it reads every pull request the caller's run sessions still record as open again from GitHub, and writes each one's state back to its own session's record. `refreshPullRequests(client)` from `@flow-state-dev/harness-manager/browser` sends it in a run of its own, and resolves `null` while another of the caller's passes is running.

Workstation sends it once as the page starts, and the *Pull requests* tab has a *Refresh* button that sends it again. The lists update by themselves as the records change.

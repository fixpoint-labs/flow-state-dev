---
"@flow-state-dev/workspace": patch
---

A pull request that `gh pr create` opened but reported as failed (or printed no link for) is now the landing, when it is open from the branch just pushed (FIX-3561). Before, the run said opening it failed and recorded nothing, so no task followed the pull request and its reviews and failing checks reached nobody. When no pull request is open, the landing still fails with `gh`'s own message.

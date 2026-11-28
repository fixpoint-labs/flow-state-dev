---
"@flow-state-dev/workspace": patch
---

A local merge of a run whose branch is gone now lands the branch its checkout is on only when the run's branch was renamed to it. Any other branch, which may be someone else's, is refused `moved-branch` and nothing is merged; the message says to rename the branch back or open a pull request (FIX-2991).

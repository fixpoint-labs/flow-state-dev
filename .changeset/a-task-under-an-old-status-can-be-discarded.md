---
"@flow-state-dev/orchestration": patch
---

A task stored under a status word from before the rename (`in_progress`, `pending`, `blocked`, …) can now be cleared from its board without editing the store (FIX-3491). A cancel sent through the board's public `updateTask_<board>` action (a person's or an app's) discards such a row: it is removed, and the holds and wait slot kept on it go with it, so nothing claims it, retries it or wakes for it. Its old status is never read as a current one, and every other write still declines it `unknown-status`, as does a model's own `updateTask` cancel. A row under a current status is cancelled as before. `TaskCollectionRef` gains an optional `discard(id)` for the same thing; it declines `disallowed` on a row whose status the board knows.

---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A lock left behind by a process that has exited no longer holds the next taker until it ages out (FIX-2995).

- **A lock names its process.** `acquireLock` now writes the host, the pid namespace (on Linux) and the process's start time beside the pid. A waiter on the same host and in the same pid namespace takes the lock at once when that pid is gone, or now names a process that started at another time (a reused pid). A lock written on another host or in another pid namespace (a container, `unshare --pid`), or in the old shape without a host, still waits for `staleAfterMs` as before. Start times are read in UTC and the C locale, so a holder and a waiter in different timezones agree.
- **`AcquireOptions.onHeld(holder)`** is called once, with the new `LockHolder` (owner, pid, host, start time, when taken), when a live holder makes a waiter wait. `acquireCheckout` passes it through as a new optional last argument.
- **A coding run waiting on its worktree says so.** harness-manager notes `Waiting for the worktree, held by <owner>` on the task while another live run holds the checkout, and `Preparing worktree…` again once it has it. A server restarted mid-run no longer leaves the next attempt on `Preparing worktree…` for the whole stale window.

Docs: apps/docs's harness-manager page (the wait note among a task's `statusNote` phases) and the workspace lock reference (a dead holder is taken over at once on the same host).

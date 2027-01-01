---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": patch
---

Workstation's automatic removal of finished worktrees (FIX-3505) no longer takes files you made by hand that git ignores. A worktree that holds one, such as a design mockup in an ignored `ideas/` folder, is kept, and the sweep's report names the file. Only known rebuildable output (`node_modules`, `dist`, `build`, `.next`, `.turbo` and similar) goes with a worktree; an ignored file it can't place, or one it can't read, keeps it. `removeMergedWorktrees` takes `keepHandMadeIgnored` to ask for this, and checks again under the host's locks just before removing; without it, ignored files still go with the worktree, as `remove` does.

A host's `remove` now refuses a worktree `git worktree lock` holds, as `locked`, before it stops any process running in it. Before, the processes were stopped and then git refused the removal, on every sweep.

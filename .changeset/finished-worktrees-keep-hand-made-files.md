---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/fsdev": patch
"@flow-state-dev/core": patch
---

Removing finished worktrees in bulk no longer takes files you made by hand that git ignores (FIX-3505). Workstation's automatic removal and `fsdev worktrees --remove-merged` both keep a worktree that holds one, such as a design mockup in an ignored `ideas/` folder, and the sweep's report names the file. Only known rebuildable output (`node_modules`, `dist`, `build`, `.next`, `.turbo` and similar) goes with a worktree; an ignored file it can't place, or one it can't read, keeps it. This makes the released `--remove-merged` sweep more cautious: a worktree it used to remove with such a file in it is now kept. A deliberate `fsdev worktrees --remove <dir>` still takes the ignored files with the worktree.

`removeMergedWorktrees` takes `rebuildable`, folders your app writes and makes again that may go too (`--remove-merged` passes a run's own files, `.flow-state/data/harness-manager`, spelled by core's new `HARNESS_MANAGER_DIR`), and checks again under the host's locks just before removing, reporting the file it found as `hand-made-ignored`.

A host's `remove` now refuses a worktree `git worktree lock` holds, as `locked`, before it stops any process running in it. Before, the processes were stopped and then git refused the removal, on every sweep. `ListedWorktree` has a new `locked` field, and a dry run reports a locked worktree as kept.

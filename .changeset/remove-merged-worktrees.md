---
"@flow-state-dev/workspace": minor
"@flow-state-dev/fsdev": minor
---

Reclaim worktrees whose work has merged (FIX-2904). `fsdev worktrees <root> --remove-merged` removes every worktree a workspace host made whose branch has merged, keeping the branch so a later run can cut the worktree again, and lists every worktree it keeps with the reason. `--dry-run` says what it would remove and removes nothing; `--gh <path>` names the `gh` it asks GitHub with.

A worktree is removed only on proof: its branch has a commit of its own past where it was cut, no pull request on it is open, and either a merge commit on the default branch brought its tip in, or a pull request on it merged into the default branch with nothing past its head. Everything else stays: a worker that has just started, a branch cut at another branch's tip, commits added after the merge, a fast-forward merge (it leaves no merge to see), uncommitted changes, a worktree a run is using, the directory the command runs from. Nothing is fetched. A merge commit counts only if it is on the default branch's tip as GitHub reports it, or as the remote does when GitHub can't be read; for a host's clone, the tip its last fetch recorded. The repository's own `origin/main` is never trusted, since any run's worktree can move it. A tip the repository hasn't fetched yet proves nothing. With neither GitHub nor the remote answering, nothing is removed, and the output says how many it couldn't read.

From code, `@flow-state-dev/workspace` exports `workMerged` (the proof, per branch), `mergeTarget` (what a host's repository is judged against) and `removeMergedWorktrees` (the sweep over a host's `list` and `remove`). New branches a host cuts now keep a reflog entry for where they were cut, which the proof reads.

Docs: packages/workspace/README.md (a "Removing merged worktrees" section: `workMerged` with `WorkMergedOptions` and the `MergedProof` it returns, including each `UnmergedCode`; `mergeTarget` and its `MergeTarget`; `removeMergedWorktrees` with `RemoveMergedOptions`, its `RemoveMergedReport` and each `SweptWorktree`), and the fsdev command reference for `fsdev worktrees --remove-merged`, `--dry-run` and `--gh`.

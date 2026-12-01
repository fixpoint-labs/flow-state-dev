---
"@flow-state-dev/workspace": patch
---

A run's commits and files are read against the base its pull request goes to (FIX-3018).

- `effectiveCut` also takes the base branch's tip when the run merged the base in after a cut the base never had (a run cut from a preview branch). Before, it took the tip only when the tip had the recorded cut in its history, so such a run counted every commit the base brought in. A run that never merged the base keeps its cut.
- `readRunCommits` takes `cut`, the recorded cut, and leaves its history out beside the effective one: a run counts only its own commits, never the preview's.
- `WorkspaceHost.baseTip` (and `recordCheckout`) take `baseBranch`, the branch the base named at the cut. A base named only as `HEAD` whose branch has no upstream (a local preview branch, or none recorded) is read as the pinned remote's default branch, asked once per repository. It never reads the branch the repository has checked out now.

Docs: packages/workspace/README.md (`baseTip`'s `baseBranch` and the `HEAD` fallback; `effectiveCut`'s rule; `readRunCommits`'s `cut`).

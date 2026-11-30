---
"@flow-state-dev/workspace": patch
---

A run's commits and files are read against what its pull request shows (FIX-3018).

- `effectiveCut` now takes the base branch's tip whenever the run's HEAD shares history with it and doesn't already contain it. Before, it took the tip only when the tip had the recorded cut in its history, so a run cut from a checkout that isn't on the base (a preview branch) kept its cut and counted every commit the base brought in when merged.
- `WorkspaceHost.baseTip` reads a base named only as `HEAD` as the pinned remote's default branch, instead of answering none. It never reads the branch the repository has checked out.
- New `pinnedDefaultBranch(pins, repository)`: `remoteDefaultBranch` from fetch pins the caller already holds.

Docs: packages/workspace/README.md (baseTip for `HEAD`; `effectiveCut`'s rule).

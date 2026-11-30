---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

Landing a run whose coding agent switched to a branch of its own now lands its commits instead of pushing an empty branch.

- **`landRun` catches the run's branch up.** When the run's checkout is on another branch (or a detached HEAD) whose commits sit on top of the run's branch, the run's branch is fast-forwarded to it and that lands, for both a merge and a pull request. When the run's branch has commits the checkout's lacks, the landing is refused `off-branch`, naming both branches.
- **A pull request the run opened itself is the landing.** When the run pushed the branch its checkout is on and opened a pull request from it whose head holds the checkout's HEAD, landing returns that pull request (`existing: true`, `branch` the run's own) and moves and pushes nothing, so no second pull request of the same commits is opened.
- **An empty run is refused before anything is pushed.** A branch with no commits over the run's base commit is refused `no-commits` ("the run made no commits on <branch>"), where it used to reach GitHub and fail with "No commits between".
- **The coding brief says to stay on the branch.** `codingBrief` now tells the agent to commit on the branch it was given and not create or switch branches.

Docs: packages/workspace/README.md (landing: the two new refusal reasons)

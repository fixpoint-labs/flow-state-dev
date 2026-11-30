---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

When a coding agent switches to a branch of its own, landing the run now lands the agent's commits instead of pushing an empty branch.

- **`landRun` catches the run's branch up.** The checkout may be on another branch, or a detached HEAD, whose commits sit on top of the run's branch. If every one of those commits was made in the run's checkout, the run's branch is fast-forwarded to it and that lands, for both a merge and a pull request.
- **When the move is refused.** Each refusal leaves the branch where it was:
  - commits the checkout didn't make (another branch's, checked out or detached onto): `off-branch`;
  - branches that each hold commits the other lacks: `off-branch`;
  - the run's branch is checked out in another checkout: `branch-checked-out`.

  A checkout left behind the run's branch lands the branch as before.
- **A refused landing puts the branch back.** When a landing is refused or fails after the fast-forward, the run's branch is moved back to where it was.
- **A pull request the run opened itself is the landing.** The run may have pushed its checkout's branch and opened a pull request from it, with a head that holds HEAD. If that pull request is one of the run's own (`LandTarget.ownPullRequests`), landing returns it (`existing: true`) and moves and pushes nothing. Any other is refused `foreign-pull-request`.
- **An empty run is refused before anything is pushed.** A branch with no commits over the run's base commit is refused `no-commits` ("The run made no commits on <branch>"). It used to reach GitHub and fail with "No commits between".
- **The coding brief says to stay on the branch.** `codingBrief` now tells the agent to commit on the branch it was given and not to create or switch branches.

Docs: packages/workspace/README.md (landing: the catch-up rule and the `off-branch`, `branch-checked-out` and `no-commits` refusals)

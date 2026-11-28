---
"@flow-state-dev/workspace": patch
---

A run whose own branch is gone no longer pushes onto a branch that already exists on the remote (FIX-2992). When the branch its checkout is on has no pull request of the run's open from it, landing first asks the remote whether that branch is already there. If it is, nothing is pushed, no pull request is opened, and the landing is refused `foreign-branch`, naming the branch: it may be someone else's work in progress. If the remote can't be asked, nothing is pushed either (`foreign-branch`). The push itself also only creates the branch (`--force-with-lease` with no expected value), so a branch that appears after the check, or one the check couldn't see, is left as it is and refused the same way.

- A renamed branch the run never pushed still lands as before.
- A branch the run renamed and pushed itself is refused too, since nothing records it as the run's. One of the run's own pull requests open from it (`LandTarget.ownPullRequests`) is that record, and lands as before.

Docs: packages/workspace/README.md (landing: the moved-branch fallback and the `foreign-branch` refusal reason)

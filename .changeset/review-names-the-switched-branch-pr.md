---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A run that switched to a branch of its own and opened its pull request there is reviewed on that pull request (FIX-3021).

- **`existingPullRequest` looks at the branch the checkout switched to.** When no pull request is open from the run's branch and its checkout is on a branch it named, a pull request open from that branch is returned with `branch` set to it and the new `unreachable: true`: a landing pushes the run's branch, so it never reaches that pull request.
- **`switchedBranch(target)`** (on `@flow-state-dev/workspace/internal`, for FSD's own packages) names the branch a run's checkout switched to beside the run's branch, read as a landing reads it (`null` when that branch diverged, HEAD is detached, or the run's branch is gone).
- **The review offers no push to it and opens no second one.** An `unreachable` pull request takes no pull-request landing, whatever its tip. A recorded pull request whose head is the run's `switchedBranch` now counts as the work's pull request (`pullRequest` on the review data).
- **No local merge beside an open pull request.** The review's `lands` no longer includes `merge` while a pull request open from the run's branch, or the work's pull request, is open (or its state couldn't be read).

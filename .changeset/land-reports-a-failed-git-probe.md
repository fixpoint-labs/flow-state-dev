---
"@flow-state-dev/workspace": patch
---

When git itself fails while `land` checks a run's branch (a timeout, or a repository it can't read), `land` now says so (FIX-3400). It used to read the failure as "no": it refused a good branch as `off-branch` or `branch-gone`, or opened a second pull request beside the run's own. A merge it can't check is undone, and the `merge-failed` message gives git's error. `existingPullRequest` rejects, or leaves out `tip`, instead of answering `diverged`.

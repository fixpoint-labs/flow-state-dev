---
"@flow-state-dev/core": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workstation": patch
---

A coding run's pull request now stacks on the open pull request its work builds on, and says what it did (FIX-3541).

- **Stacked pull requests.** A run's branch may hold an open pull request's head commit that its base lacks, or a tip of that pull request's branch the run fetched before it moved on. Then the pull request opens into that pull request's branch, into whatever base that one asks for, and the nearest one wins when several are stacked. Its description adds "Stacked on #N: merge it after #N." When GitHub can't be asked which pull requests are open, it opens into the base, and its description says so.
- **Landing again.** A later landing pushes to the run's own stacked pull request (`LandTarget.ownPullRequests`) in preference to one into the base, even after the pull request below has closed. Just before opening one, a pull request already open from the run's branch, into any base, is used instead of opening a second.
- **Titles.** An accepted run's pull request is titled by its one commit's subject, else the task's title, else the goal's first line. A title that has to be shortened is cut at a word and ends with `…`.
- **What a run is told.** A worktree run is told its commits are pushed for it: to the task's pull request while it is open, otherwise into a new one. Its report must say that, never that nothing is pushed. The note that wakes it with news on its pull request no longer tells it to push.
- **`pullRequestNumberOfKey(key)`** (`@flow-state-dev/core/harness`) reads the number back from a `pullRequestKey`, or `null` when the key ends in no positive whole number.
- **Workstation:** `WORKSTATION_GITHUB_REVIEWERS` stops the start, naming `GITHUB_REVIEWERS`. Nothing reads that name, so a reviewer listed only there was never heard on a coding run's pull request.

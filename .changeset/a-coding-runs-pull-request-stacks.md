---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workstation": patch
---

A coding run's pull request now stacks on the open pull request its work builds on, and says what it did (FIX-3541).

- **Stacked pull requests.** When a run's branch holds an open pull request's head commit that its base lacks, the pull request opens into that pull request's branch, not the base. Its description adds "Stacked on #N: merge it after #N." A later landing finds the stacked pull request among the run's own (`LandTarget.ownPullRequests`) and pushes to it, even after the one below has closed, and opens no second one into the base.
- **Titles.** An accepted run's pull request is titled by its one commit's subject, else the task's title, else the goal's first sentence. A title that has to be shortened is cut at a word.
- **What a run is told.** A turn that comes after the task's pull request opened is told that its commits are pushed to that pull request when it finishes, so its report says so. The note that wakes it with news on its pull request no longer tells it to push.
- **Workstation:** `WORKSTATION_GITHUB_REVIEWERS` stops the start, naming `GITHUB_REVIEWERS`. Nothing reads that name, so a reviewer listed only there was never heard on a coding run's pull request.

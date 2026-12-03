---
"@flow-state-dev/harness-manager": patch
---

The coding board view carries each task's pull requests, and a run's review stops can be read once (FIX-3093).

- **`recordedPullRequests` on `CodingBoardTask`.** The pull requests the task's run session recorded, each with its link, title and state as last seen: what `readSessionPullRequests` reads of that session. The board's read is woken when a record changes (a merge, a close), so a screen that lists a conversation's tasks shows their pull requests with no read, and no poll, per run session. Empty with no run. Optional: a client reading a server from before it treats a missing field as none.
- **`readReviewStops(client, runSessionId)`** from `@flow-state-dev/harness-manager/browser`. A run session's review stops, oldest first, in one read with no stream. Use it for a card in a list of waiting tasks; a browser allows six connections to a host, so a stream per card stops every other request on the page.

Docs: apps/docs/docs/reference/harness-runs.md (`recordedPullRequests` on the coding board's task; `readReviewStops` beside the review rounds).

---
"@flow-state-dev/workforce": patch
"@flow-state-dev/orchestration": patch
"@flow-state-dev/harness-manager": patch
---

Every event about a coding task's pull request reaches the task (FIX-2994).

- When several reviews, comments and checks arrived together for a coding task waiting on its pull request, the first woke it and the rest were refused as "still running" while marked delivered, so they were lost. They now steer the task: the turn the first one woke reads them all, in order.
- Later events from the same service join the first one's place on the task until a turn reads them, up to 8,000 characters, so a CI run of many checks doesn't use up the 20 messages a task can take.
- A message the task has no room for ends `refused` in the message log, with the reason, instead of `delivered`.
- **`messageReceivedEntry({ steersOpenTask: true })`** (workforce) is how a flow asks for this. The coding worker flow sets it; on any other flow a message to an open task is still conversation.

Docs: apps/docs/docs/reference/harness-runs.md (what a message to a coding task still open does)

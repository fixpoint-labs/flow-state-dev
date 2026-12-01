---
"@flow-state-dev/harness-manager": minor
---

The coding board view's task names its requests (FIX-3019).

- **`requests` on `CodingBoardTask`.** On the task the input's `taskId` names, the requests its runs were admitted under, every attempt's, once each; `null` on every other task. A run session can hold several tasks' work (a follow-up runs in the same session), so a screen filters the session's items to these requests to show one task's own work. Optional: a client reading a server from before it treats a missing field as unknown.

Docs: apps/docs/docs/reference/harness-runs.md (`requests` on the coding board's task, and why a popup filters its run session's items by it).

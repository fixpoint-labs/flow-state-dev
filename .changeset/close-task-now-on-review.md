---
"@flow-state-dev/harness-manager": minor
---

A review's accept can close the task now (FIX-3023).

- **`harnessReviewAnswerSchema` takes `close: true` on an accept that lands nothing.** The task completes at once instead of waiting for its pull requests to merge or close; the pull requests are left as they are. Without it, an accept on a task with a pull request still waits on it, as before.

Docs: packages/harness-manager/README.md (the review answer's `close`).

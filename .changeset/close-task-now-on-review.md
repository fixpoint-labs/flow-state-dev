---
"@flow-state-dev/harness-manager": minor
---

A review's accept can close the task now (FIX-3023).

- **`harnessReviewAnswerSchema` takes `close: true` on an accept that lands nothing.** The task completes at once instead of waiting for its pull requests to merge or close; the pull requests are left as they are. Without it, an accept on a task with a pull request still waits on it, as before. `close` together with `land` is refused when it is given.
- **The review's data carries `awaitsPullRequests`** (`ReviewDetail.awaitsPullRequests`): whether an accept that lands nothing waits on the task's pull requests, so a card offers closing only then. `reviewDetail` reads it as `false` on a review recorded before it.

Docs: packages/harness-manager/README.md (the review answer's `close`, and `awaitsPullRequests` on the review data).

---
"@flow-state-dev/harness-manager": patch
---

The goal judge is advice now (FIX-3030). Its verdict never fails an attempt, retries it, briefs the next attempt or holds the task on a question: a run that passed its mode's check settles on that check, whatever the judge read.

- **A confident `not-done` or `ask`** (at or over the judge's floor) is said on the run's stream as a status note. With `reviewChanges` on, the run goes to review like any other, and the review prompt names the judge's verdict as information.
- **The review stop's `data.judge` carries `floor`**, the confidence the verdict was read against. `reviewDetail` reads it as `judge.floor`, `null` for a review recorded before this change. A screen can show a `not-done` or `ask` under the floor as unsure.
- **`awaitPullRequests` is unchanged**: a run that opened a pull request still waits on it.

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md, wherever the judge is said to fail an attempt, brief a retry or hold a question.

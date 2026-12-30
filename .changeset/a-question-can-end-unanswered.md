---
"@flow-state-dev/core": patch
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
---

A question a worker asked can now end without an answer, and a finished task no longer makes a worker repeat itself (FIX-3459).

- A question asked with `askUser` outside a task has a Skip button. The worker is told it was skipped, and goes on without the answer. In your own blocks, `ctx.suspendForUser({ kind: "input", optional: true, ... })` does the same and returns `{ cancelled: false, skipped: true }` when the user skips.
- Tell a worker that its question is no longer needed and it withdraws it, with a new tool, `withdrawQuestion`. The tool is offered only on a turn your own message started, while a question in that conversation waits, and reaches no other conversation's questions.
- When a task's ending starts a worker's turn, the result now says that you sent nothing new, so the worker reports the result instead of answering your earlier message again.

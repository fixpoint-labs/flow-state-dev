---
"@flow-state-dev/orchestration": minor
---

`askMidway` takes a prompt per question and nothing else (FIX-3099).

- **`askMidway(ctx, ledger, questions)` no longer accepts `kind`, `title` or `onNo` on a question.** No caller passed them. Each question is `{ prompt }` and opens a plain question hold, as it did when those fields were left out. To file a confirm question with `onNo`, file it on the task with `createTask({ questions })`; there is no replacement for a midway confirm.

Docs: apps/docs/docs/reference/task-collections.md already shows `askMidway(ctx, tasks, [{ prompt }])`; no page change needed.

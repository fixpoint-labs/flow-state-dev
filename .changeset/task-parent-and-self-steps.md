---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/engine": patch
---

A task filed from another task's turn names that task in `parent`, which replaces `filedByTask`, and `listTasks({ under: id })` lists the whole tree below a task (FIX-3302). A worker's own steps are now tasks filed for `"self"` on its board, replacing the `plan` ledger: rename `filedByTask` reads to `parent`, and file a step with `createTask({ assignee: "self", ... })`. `planned(turn, answerAgain)` now requires its answer-again source; a flow with none mounts its turn as it is, in place of `planned(turn)`. A Workforce task's brief carries the results of the tasks it depends on. In the engine, a same-value write against a row another request keeps writing no longer fails with `concurrent_modification`.

Docs: apps/docs/docs/concepts/tasks-and-boards.md

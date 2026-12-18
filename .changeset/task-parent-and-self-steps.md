---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/engine": patch
---

A sub-task names its task with one field, `parent`, and a worker's own steps are tasks for `"self"` on its board (FIX-3302).

- **`parent` replaces `filedByTask`.** A task filed from a task's turn gets that task as its `parent` (a filing may name another task on the same board, which must be open); it is set at filing and never changes. `TaskFilter.parent` lists one level, and `listTasks({ under: id })` lists the whole tree below a task, across the sessions its pieces were filed from, through an index on `parent`. A stored row's old `filedByTask` and piece marks are read by nothing: such a row is a task with no parent.
- **A parent ends after its children.** `complete` on a task with an open child is declined `children-open`. A task's turn that ends with children open leaves the task `waiting` on them, as before.
- **A worker's steps are tasks for `"self"`.** On a flow that takes tasks, `createTask({ assignee: "self", ... })` from the worker's own turn files a task stored under the worker's id, on the board it files on. The board starts it once its `deps` end, a delegate's task among them, in a session of its own, through the flow's task entry. Filed from a task's turn, the steps are that task's children. Filed from a conversation's turn, the last open step's ending wakes the conversation to answer with them; the earlier ones land as lines. A turn woken by its own steps files more for `"self"` at most `MAX_ANSWERS_AGAIN` times in a row, then is refused `self_step_limit`. A step runs in a session of its own (`session: "ongoing"` is refused), and neither a step nor a delegate's task moves across the line between them (`step_and_task_filed_apart`).
- **The `plan` ledger is gone**, with its refusal `deps_across_ledgers`. `planned(turn, answerAgain?)` keeps only the answer-again step; with no source it returns the turn as it is.
- **Engine:** a same-value write (core's `readCommitted`) against a row another request keeps writing returns the row the store last answered, instead of failing `concurrent_modification` once its retries run out.

Docs: the task-board page's sub-tasks section takes `parent` and `under`; its section on a worker planning its own steps takes tasks for `"self"`, how they run and wake the filer, and the cap.

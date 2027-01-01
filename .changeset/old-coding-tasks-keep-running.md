---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workforce": patch
---

A coding task filed before what a coding task takes last changed keeps running (FIX-3543). Its claim checks its stored input again as a filing would now: the fields a coding task refuses, its mode and what the mode needs, its issue, where it works and its model. If the input still fits, the task runs, including when an event about its pull request wakes it. Before, any change to the task input's declaration, even a reworded field description, refused every task filed earlier with `task_outdated`.

A stored input that no longer fits, or a task the coding flow never checked, is still refused as `task_outdated`. The task now ends on that attempt instead of spending its retries on a refusal no retry can change, and the message names what no longer fits and says how to carry the work on: file a follow-up with `createTask({ followUpOf })`, or file the task again. The same goes for any worker flow that declares its task input: a stored input that no longer parses ends its task on the first attempt, and the refusal says to file a follow-up.

`isCheckedCodingTask(task)` is now true for a task the coding flow's filing check wrote under an earlier declaration too, so a reader of stored coding tasks (the coding board among them) reads that task's `mode`, `issue` and `pullRequest` as the claim does.

Docs: apps/docs/docs/reference/kits.md (the `task_outdated` and `isCheckedCodingTask` paragraphs under the harness kit's task input).

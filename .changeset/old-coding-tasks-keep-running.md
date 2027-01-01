---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workforce": patch
---

A coding task filed before what a coding task takes last changed keeps running (FIX-3543), including when an event about its pull request wakes it. Before, any change to the task input's declaration, even a reworded field description, refused every task filed earlier with `task_outdated` at its next claim, and each refusal spent the task's retries.

Today's rules decide whether a stored coding task still fits, whatever declaration it was filed under. Before its first run, a claim refuses a field a coding task doesn't take, an issue that isn't a tracker issue, or a place to work the app won't take. At every claim it refuses a mode the app no longer has or a mode whose required input is missing. A model its agent no longer lists runs on the agent's default, as before. A task that already started is never ended by a rule that changed after it started.

A task filed under an earlier declaration that names a wider place than the app's default (the user's current branch, or a pull request) starts only if it carries the user's yes to what the app asks today. Otherwise it is refused as `approval_needed`: file it again to be asked.

These refusals, and `task_outdated` for a task the coding flow never checked, now end the task on that attempt instead of spending its retries, and say how to carry the work on: file a follow-up with `createTask({ followUpOf })`, or file the task again. The same goes for any worker flow that declares its task input: a stored input that no longer parses ends its task on the first attempt, and the refusal says to file a follow-up. A refusal from the flow's own filler at claim is still an ordinary failure that a retry may clear.

`isCheckedCodingTask(task)` is now true for a task the coding flow's filing check wrote under an earlier declaration too, so a reader of stored coding tasks reads that task's `mode`, `issue` and `pullRequest` as filed. It says the fields were checked when filed, not that the task still fits today's rules: the claim decides that.

Docs: apps/docs/docs/reference/kits.md (the `task_outdated` and `isCheckedCodingTask` paragraphs under the harness kit's task input).

---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/teammates": patch
"@flow-state-dev/shift-manager": patch
---

A worker asks the user with one tool, `askUser` (FIX-3300). Work is a task, news is a tell, and a question that blocks is asked: `askUser` to the user here, and, in a later release, `askSession` to a teammate.

- **`askUser({ questions, deadline? })` replaces `holdTaskForUser` and the `suspendForUser` tool.** `questions` is one or more `{ kind: "question", prompt, title? }`, or exactly one `{ kind: "approval", prompt, title?, onReject? }`, or exactly one `{ kind: "review", prompt, title?, data }`; any other mix is refused by the tool's schema. The model never picks how the turn waits:
  - On a task, questions are the task's own holds: the turn ends, and the answers start its next turn on the same attempt. An approval stops the turn in place where the host has durable execution (mirrored as the task's hold), and is the task's own hold where it doesn't. A No cancels the task unless `onReject: "continue"`; a deadline is never a No.
  - With no task, a question, an approval and a review all stop the turn (`ctx.suspendForUser`): the Inbox lists it with no task, and the answer is the tool's result. Several questions stop one after another, each its own Inbox entry. `onReject` there is refused by name, `on_reject_needs_a_task`.
  - A review always stops the turn, and is refused by name (`review_needs_a_stop`) on a host without durable execution.
  - A turn waits with one call at a time: a second `askUser` in the same step is refused, `one_wait_per_turn`. Once a stop is answered the turn may ask again.
  - `deadline` is how long it waits, in milliseconds; omitted, the host's `userDeadlineMs` applies, else none.
- **`createTask`'s `questions` is now `askUser`**, on the tool and on `TaskInit` both, taking the same list: one or more questions, or one approval, held before the task starts. A filing that still names `questions` is refused by name, `questions_renamed`, and files nothing. A review at filing is refused by name, `review_needs_a_turn`. An empty list is refused by the schema.
- **The `confirm` hold is now `approval`, and its `onNo` is `onReject`.** A task's own hold reads `{ kind: "approval", prompt, onReject }`; `updateTask`'s answer to one still takes `done`, refused as `approval_takes_done` without it. A stored row with a `confirm` hold is not read: before 1.0 an old record is abandoned. The Inbox's own-hold answer for an approval is `{ approved, note? }` (was `{ done, note? }`), and the Inbox no longer lists a `"confirm"`.
- `createHoldTaskForUser` and `createSuspendForUserTool` leave the orchestration root; the one tool's factory is internal. Workforce's session board exposes it as `askUser` (was `questions`). A question asked midway can be an approval as well.
- **Teammates'** coordinator asks with `askUser`, every question in one call. **Shift Manager's** Inbox answers a task's approval with a yes or a no.

Docs: the task-board and task-collections reference pages, the delegating-work and human-in-the-loop pages name `askUser` in place of `holdTaskForUser` and the `suspendForUser` tool (`ctx.suspendForUser` is unchanged), `createTask`'s `askUser` field in place of `questions`, and an `approval` with `onReject` in place of a `confirm` with `onNo`; the glossary's *Ask* entry becomes the umbrella, a blocking question with two tools.

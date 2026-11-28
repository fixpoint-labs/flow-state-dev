---
"@flow-state-dev/orchestration": minor
---

A board kept per session can be reached in another session through its own capability (FIX-2946, D1).

- **`ctx.cap.<name>.at({ session })`** answers the board in another of the owner's sessions, with the same verbs as the session's own accessor: `createTask`, `getTask`, `listTasks`, `countTasks` and `tasks()`. The session is admitted as `ctx.resources.at` admits it: a session of another user, organization or tenant, or one nobody holds, rejects every verb with `SessionNotFoundError`.
- **`ctx.cap.<name>.acrossSessions().list({ after, where })`** reads the board in every session the owner has, one page at a time, each row with the session that holds it. `where: { taskId }` finds one task by its id in whichever session holds it, answered by the row's key in the store's query. Read-only; in a view it is heard on the owner's change topic.
- **Only a board on a durable, session-scoped collection has them**, by type: `defineTaskCollection({ scope: "session" })` passed to `taskBoard({ collection })`. A user- or org-scoped board, a request or sequencer board, and a factory board have no other session's board to name, and calling either method on them is a compile error. `defineTaskCollection` now carries its declared scope in its type (`DefinedTaskCollection<"session">`).

Docs: apps/docs/docs/reference/task-board.md (the capability's methods gain `at` and `acrossSessions`, and which boards have them) and apps/docs/docs/concepts/tasks-and-boards.md (a board kept per session is reached by naming the session).

---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/core": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/shift-manager": patch
---

Task boards are kept per session (FIX-2946). A conversation's board and a worker's plan are its session's own, and another session reaches one by naming it.

- **Breaking: `partitionBy` is gone.** A board kept per conversation is a session-scoped ledger: `defineTaskCollection({ id, scope: "session" })`. A ledger declared with `partitionBy` is refused by name. `findTaskPartitions`, the `byTaskId` index, `TaskPartitionContext` and `TaskPartitionFn` are gone.
- **A session-scoped board can hand its rows to other sessions.** A dispatching board on a session-scoped ledger is no longer refused: the claim names the session whose board holds the row (`TaskClaimTicket.session`, `TaskCollectionRef.session`, and `session` on the task dispatch envelope, in place of `partition`), and the receiving gate reads the row on that session's board through `ctx.resources.at`. A dispatch naming a `partition`, from an older release, is refused by name.
- **`ctx.cap.<name>.task()`** names the task a claimed worker runs and the session whose board holds it, set by the claim gate from the row it verified. Settle there: `ctx.cap.<name>.at({ session: ctx.cap.<name>.task()!.session })`.
- **`ctx.cap.<name>.acrossSessions().list({ where: { session } })`** reads one session's board; `{ session, taskId }` one row there.
- **Only a board kept per session has the reach**, by type: a lineage-shared session board (`sharedToLineage: true`) has no `at`, `acrossSessions` or `task`, since its rows aren't kept per session. `PerSessionLedger` names the shape.
- **The filer of a row is `Task.filer`.** `DeclaredDelivery.legacyFiler` and `filerResolver` are gone.
- **Workforce**: the conversation and plan ledgers are session-scoped. The coding board, the worker sessions view and the Inbox read across the user's sessions. A message to a task by id finds its board with one read filtered by the row's key. `backfillBoardWakes` is gone. Rows the earlier partitioned ledgers stored are not moved: reset that data.
- **Harness manager**: a claim names its board's `session`, not a `partition` (`harnessClaimSchema`, `HarnessLedgers`); a run's identity is keyed by the board's session.

Docs: apps/docs/docs/reference/task-board.md and apps/docs/docs/concepts/tasks-and-boards.md (where a board lives: one per session, reached by naming the session; `task()` on the capability; `partitionBy` gone), apps/docs/docs/reference/task-collections.md (no `partitionBy`; a session-scoped ledger can be dispatched from), packages/workforce/README.md (boards per session; reset stored boards).

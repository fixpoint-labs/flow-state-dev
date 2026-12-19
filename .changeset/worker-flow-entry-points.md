---
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/shift-manager": patch
---

A worker flow declares three entry points, and `workerFlow` installs its task board (FIX-3303).

- **Three entry points.** A `workerFlow` build gets `(installation, taskBoard)` and returns the flow's definition with `onMessageReceived` (another worker's message), `onTaskReceived` (a task for this worker, a turn or an entry `workerTaskEntry` built) and `onTaskSettled` (a task this flow filed ended) beside its actions. `workerFlow` defines it with the session's task board installed: the task actions, the board's views, its internal entries and the task entry. The flow's turns compose `taskBoard.tools`; its own blocks reach the board with `taskBoard.tasks(ctx)`, `taskBoard.planned` and `taskBoard.triggerPass`. With no `onTaskSettled`, an ending lands as a line and wakes no turn. Its roles are read from what it declares, so `roles` beside a definition is refused. A misspelled entry point, an `onTaskReceived` under `task.actions`, or a piece the board installs declared by hand is refused by name.
- **Where a tell by name lands.** Beside `onMessageReceived`, a definition may declare `messageSession(ctx, { from, userVisible })`, which `workerFlow` puts on the entry it installs: the session a tell by name to this worker lands in (see the message boards note).
- **`work` is now `onTaskReceived`.** The task entry's old name is refused by name at hire.
- **Removed:** `defineSessionBoard`, `SessionBoard` and `SessionBoardOptions` (declare the entry points instead), and orchestration's notice policy (`decideNotice`, `NoticePolicy`, `NoticeDecision`). A retried ending still runs the board, and a waited-on ending still resumes its filer.
- **Registration refuses a worker whose `delegates:` names no worker that takes tasks**, on a flow that runs a task board, naming the worker and the list.
- **The entry points, by name:** `WORKER_ENTRY_POINTS` lists them, `WorkerEntryPoint` is one of them, and `WorkerFlowEntryPoints` types a definition's three. `WorkerTaskBoard` is what a build's `taskBoard` holds.
- **One board name:** `WORKER_TASK_BOARD_ID` (`"tasks"`), from `@flow-state-dev/workforce` and `/browser`, replaces the literal.
- **Renamed so a public name says which board:** `filingConversationBoard` → `filingTaskBoard`; orchestration's `createCheckBoard` → `createCheckTaskBoard` and `TaskToolActionsBoard` → `TaskToolActionsTaskBoard`; harness-manager's `SessionDoorBoard` → `SessionDoorTaskBoard`, `runBoardSegment` → `runTaskBoardSegment`, and the session door's `board` option → `taskBoard` (the old option is refused by name).

Docs: packages/workforce/README.md (`workerFlow((installation, taskBoard) => ({ ... }))` with its three entry points, `WORKER_ENTRY_POINTS`, `WorkerEntryPoint`, `WorkerFlowEntryPoints`, `WorkerTaskBoard`, `WORKER_TASK_BOARD_ID`, `filingTaskBoard` for `filingConversationBoard`, and `defineAgentWorkerFlow`, which builds the built-in `agent` flow for an app that registers its own copy under `workerFlows`) and packages/harness-manager/README.md (`SessionDoorTaskBoard`, `runTaskBoardSegment` and the session door's `taskBoard` option, for their old names); the workers guide's custom worker flow page takes the three entry points and `workerFlow((installation, taskBoard) => ({ ... }))` in place of `defineSessionBoard` and its spreads; the reference tables for worker roles and task tools drop `defineSessionBoard` and name `workerFlow`, `onTaskReceived` and `WORKER_TASK_BOARD_ID`; the task-collections reference drops the notice policy.

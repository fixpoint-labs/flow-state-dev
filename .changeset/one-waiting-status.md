---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/patterns": patch
"@flow-state-dev/devtool": patch
"@flow-state-dev/shift-manager": patch
"@flow-state-dev/teammates": patch
---

A task that isn't moving says so one way: its status is `waiting`, and its holds say on what (FIX-3301). A task stores its status in the words apps show, `queued`, `running`, `waiting`, `done`, `failed` and `cancelled`, with no second word beside it.

- **The stored words change.** `pending` is `queued`, `in_progress` is `running`, `completed` is `done` and `errored` is `failed`. `held` is gone as a status: a task filed with `held: true` is `waiting` on its release, and a release puts it `queued`. `listTasks`' status filter, `updateTask`'s `status` (`"waiting"` holds a filed task, `"queued"` releases it) and `TaskBoardCounts`' keys take the new words. The change kinds and a notice's endings (`completed`, `errored`, `held`, `released`, …) keep theirs.
- **`keptOpenBy` is gone.** A task whose turn ended on work it filed is `waiting` on a `children` hold; one whose request stopped is `waiting` on that stop's hold; one owed a turn for a steer is `queued`, and the next claim takes it, so it is never left open with nothing to run it. A collection's `setKeptOpenBy` is `parkTurn(id, on)`, and a park or take-up that moves the status publishes a `task-change` item with `kind: "parked"`. Every `waiting` task has at least one open hold; the board's own (`release`, `children`, `suspended`) have `source.kind: "board"` and never reach the Inbox. A filing that asks for `status: "waiting"` with no hold is refused. `waitsForRelease(task)` from `@flow-state-dev/orchestration/tasks` says whether a task waits on its filer's release.
- **The task view reads the stored status.** `TaskView.state` and `TaskViewStatus` are gone: a view's `status` is the stored one, and *waiting on you* is its `hold`. Harness Manager's coding board rows and Teammates' task signals read `status` too.
- **A model's release follows the filing rule.** `updateTask({ id, status: "queued" })` on a held task with no assignee gives it to the board's one worker, or is refused `no_taker` naming who can take it, and the task stays `waiting`. An action's caller releases as before.
- **A row stored under an old word is refused by that word** (`unknown-status`): nothing claims it and every write declines. Boards written before this change start fresh.

Docs: the items and task-collections references list `parked` among a `task-change` item's `kind` values; the task-board page's status table and the *Hold* glossary entry take the six words and the holds that say why; `keptOpenBy` leaves the task-board, background-work and task-collections reference pages.

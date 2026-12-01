# sessions-reach › boards are per session

**Issue:** FIX-2946 (epic FIX-2941). Its spec's goal: `specs/issues/FIX-2946/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** em files a task in one conversation, coder settles it from its own session, em's turn starts once, and Shift Manager's board shows it with a sub-task filed in a session made after the board opened, with no partition left in the code.

**Input:** `fixtures/default.json`: the concept doc's CSV export story, as the person's ask to em and the sub-task coder files. Held out: `GOAL_FIXTURE=alternate.json` (another feature, other words) must pass too, 2 of 3 runs on the real model. Per store (SQLite, Postgres), a real `serve()` host on a bound port with push: the workforce kit over a tree made at run time, and the harness kit, which serves the coding board view (no task runs on a harness). `eng.em` is on the kit's built-in `agent` flow, on the real model, delegate `eng.coder`. `eng.coder` is on a goal-local `builder` flow whose turn runs no model: its first turn on a task files the fixture's sub-task for `eng.tester` on its own session's board and ends; the turn that piece's ending wakes answers, which settles coder's task on the conversation's board. `eng.tester` is on a goal-local `tester` flow that answers after 5 s. One verified person; every session is born from an action at the host's door.

**Signal:** each failure is tagged `<assertion>:<store>`, except the sweep's.

- **task-shown**: em's task, on the launch chat's board, appears on Shift Manager's Tasks board within 2 s of its filing (the time the screen first showed it, less the row's `createdAt`). The Tasks board is the Inbox view (`inboxViewRef`), the read Shift Manager's Tasks screen and Inbox make, watched by the client's own `watchView` with its poll off, opened before em was asked.
- **late-subtask-shown**: coder's sub-task appears on the same screen within 2 s of its filing, on the board of a session made after the screen opened (that session's `createdAt`, read over HTTP).
- **same-task-on-every-screen**: read afresh once the work ends, em's task is on the Tasks board (the Inbox view, with done rows), the TASKS panel (the conversation board view, `conversationBoardViewRef`, which a task's screen and the feed's task cards read too) and the coding board (`codingBoardViewRef`).
- **settled-once**: em's task is `completed`, and the session turns view shows exactly one turn of em's started at or after its `completedAt`, read 5 s after nothing runs.
- **no-partition-left** (the sweep): no `partitionBy:` declaration in `packages/orchestration/src/tasks`, `packages/orchestration/src/task-board` or workforce's conversation and plan ledgers (the refusal that names `partitionBy` by its old name only reads it); no `findTaskPartitions` or `boardAboveOf` in any package's `src`; no `byTaskId` in orchestration. The skills library's `partitionBy` is FIX-2948's and is not swept.
- **screens-read-across-sessions** (the sweep): no `taskListViewRef` in `packages/shift-manager/src`: no Shift Manager screen reads a board through a session.
- **em-filed** is not graded: em's first turn filing no task for coder is a model miss, retried on a fresh host (`GOAL_ATTEMPTS`, default 3), and reported as a failure only once every attempt missed.

**Anti-game:** every row assertion reads a view's answer as Shift Manager reads it: the live screen's answers, timed as they arrived, or the same views read over HTTP. em's turns are the session turns view's answer. Nothing reads `createTask`'s or the settle's return, a store method or a block's output; the store is read only to wait until nothing runs. The latency claims are read from the live screen alone, with its poll off, so only a notice it heard can show a row.

**Model:** real for em: the goals library's default model through the gateway (`gatewayModel(goalModel())`; `GOAL_MODEL` overrides), gated on a key that serves it (`keysServing`). coder and tester run no model.

**Run:** `pnpm --dir goals exec tsx sessions-reach/boards-per-session/run.mts`. Postgres needs `initdb` and `pg_ctl` on `PATH`, or `FSD_DB_URL`. `GOAL_STORES=sqlite,postgres` narrows the stores. On demand only, never a CI gate.

**Controls:** `GOAL_CONTROL=<name>` on the same command, a scratch patch applied as the process loads its modules (`goals/lib/module-patch.mts`), printed by the run and refused when it never reached the code.

- `topic-off` (no write publishes on the owner's change topic, `packages/engine/src/bus/scope-changes.ts`) must FAIL **`late-subtask-shown`** on every store. Known co-failure: `task-shown` (em's task is filed after the screen opened too, and its filing is heard the same way). The rest hold: the fresh reads and the turns view don't depend on push.

**Before-state:** `main` before this goal's PR fails **`screens-read-across-sessions`**: Shift Manager's conversation board read went through the board's session view (`taskListViewRef` in `src/lib/conversation-tasks.ts`). `main` before FIX-2946's second PR also fails **`no-partition-left`**.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-01 | fix/FIX-2946-boards-per-session-3 on 581d673657, uncommitted | vercel:openai/gpt-5.4-mini | PASS | SQLite and Postgres (initdb, PG 16), first attempt each. Task shown 160 / 28 ms after filing, sub-task 48 / 16 ms, its board a session made 4411 / 2472 ms after the screen opened; em's turns after the settle 1 of 2 on each. Sweep: 83 board sources, 123 Shift Manager sources, nothing found |
| 2026-12-01 | same | vercel:openai/gpt-5.4-mini | PASS ×3 · `alternate.json` | 3 of 3 runs, both stores, first attempt each: task shown 118–140 / 25–26 ms, sub-task 77–98 / 12–20 ms; em's turns after the settle 1 each |
| 2026-12-01 | same | vercel:openai/gpt-5.4-mini | FAIL (expected) · `topic-off` | SQLite and Postgres: `late-subtask-shown` (never shown; a fresh read holds it, on the task session's board) and `task-shown`; `same-task-on-every-screen` and `settled-once` hold |
| 2026-12-01 | same, `conversation-tasks.ts` at `origin/main` | n/a (sweep only, `GOAL_STORES=,`) | FAIL (expected) | `screens-read-across-sessions`: `packages/shift-manager/src/lib/conversation-tasks.ts` read a board through a session. With this PR's file, the sweep passes |

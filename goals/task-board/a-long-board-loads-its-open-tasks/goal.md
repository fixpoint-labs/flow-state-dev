# task-board › it loads only its open tasks, however long its history

**Issue:** FIX-3306
**Outcome:** Opening a durable task board costs what its open work costs. A request that dispatches reads the board's open tasks and no finished one; its history is read a page at a time, newest first, with a cursor to the next page; a finished task is read by its id alone. A board with ten thousand finished tasks opens as fast as one with none.
**Input:** `fixtures/default.json`: two boards, each in a session of its own: 10,000 finished and 20 open tasks, and 100 finished and 2,000 open; a page of 50. Seeded through the board's resource collection, after the board was first opened empty. Held-out: `GOAL_FIXTURE=alternate.json` (3,333 finished and 7 open, 500 and 500, a page of 25) must pass too, and so must any other fixture of the same shape.
**Signal:** on the in-memory, SQLite (file) and Postgres (PGlite) stores:
- **(a)** the dispatch request reads no more rows than the board's open tasks, no finished row, and claims an open task (`a:<store>:<board>`).
- **(b)** a history read returns one page (the page size, the newest finished tasks, newest first) and a cursor, reads no more finished rows than the page, and the cursor's request returns the next page (`b:<store>:<board>`).
- **(c)** a finished task by id is one read of that finished row, and comes back finished (`c:<store>:<board>`).
**Anti-game:** The check counts the rows the store hands back to each request (`get`, `getByPrefix`, `getAll`, `listAcrossSessions`, wrapped on the store under a real `createFlowState` host), never wall time, which a fast disk hides. It reads the board through the board's own handle, as a flow does, and never mocks the store. The pages are graded against the seeded ids, so a page that came back empty or out of order fails; every graded list is floored with `tell.over`, so an empty read is CAN'T TELL.
**Model:** n/a
**Run:** `pnpm tsx goals/task-board/a-long-board-loads-its-open-tasks/run.mts`
**Controls:**
- **Today's `main`.** Check out `origin/main` in a scratch worktree, `pnpm install --offline`, build `engine`, `store-sqlite`, `store-postgres` and `orchestration` with `tsc -b`, copy this directory into it and run the same command. Must FAIL (a), (b) and (c) on every store: a request there reads every row (10,020 on the long board), and the board has no page read. The run takes the board's status names from the task schema it is built on, since `main` still calls them `completed` and `pending`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | b28460e (origin/main, the control) | n/a | FAIL (expected) | 24 failures, (a), (b) and (c) on every store and board: dispatch read 10,020 rows on the long board (10,000 finished) and 2,100 on the wide one; no history page read; a finished task by id read 10,001 and 101 finished rows |
| 2026-12-18 | af8fb0e (fix-3306-open-tasks) | n/a | PASS | memory, SQLite, Postgres: dispatch read 20 rows (0 finished) on the long board, 2,000 (0 finished) on the wide one; history page 50 newest finished + cursor, 50 finished read, the cursor's page the next 50; by id 1 finished row read |
| 2026-12-18 | af8fb0e (fix-3306-open-tasks) | n/a | PASS · `alternate.json` | 3,333 finished + 7 open: dispatch read 7; 500 + 500: dispatch read 500; pages of 25 with cursor, 25 finished read; by id 1 finished row, on all three stores |

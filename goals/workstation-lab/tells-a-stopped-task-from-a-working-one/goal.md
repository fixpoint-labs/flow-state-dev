# workstation-lab › it tells a stopped task from a working one

**Issue:** FIX-2394 (epic FIX-2369), the Workstation lab. The same check runs on the Claude
Code-style lab (`goals/claude-code-style-lab/tells-a-stopped-task-from-a-working-one`), from one
module, `goals/lib/task-signals.mts`.

**Outcome:** In the Workstation lab, a person tells a task that is working from one whose run has
stopped, and sees how long each running task has worked on this attempt, from the teammate's
panel, without opening the task or asking a model.

**Input:** coding tasks filed on Lead's conversation board through its own `createTask`
action, as a screen files one, for `teammates.cursor` on the lab's scripted harness
(`GOAL_HARNESS=stub`, a 4-minute pause before each step). It is **held-out**: no worker file, flow
or page names the tasks' titles or goals.

**Signal:** `fsdev dev --app @flow-state-dev/workstation/app` on a fresh store over a scratch git
checkout, one browser on Lead's panel. Each leg grades the row's words on the page
against the board's own `listTasks` row. A card says a run works by its clock alone, read here as
`working · <clock>`, and wears a chip, `quiet for 4m`, once the run has stopped answering.

- **clock**: a task runs 30 s, is cancelled and retried. Within 20 s its row reads `working · …`
  within 5 s of now − the retried run's `run.startedAt`, and 4 s later it reads more.
- **alive**: a run in one 4-minute step (its request renewing the row's lease) reads `working · …`
  on every read of the row, about every 3 s, for those 4 minutes, and never `quiet`.
- **quiet**: the host is killed mid-run (`crashAndRestart`, SIGKILL to its process group), kept
  down 4 minutes, and served again on the same store. Before the board takes the row back (its
  `attempts` changes or its lease is no longer lapsed), the row reads `quiet for` at least 4m.
  The server comes back on the same port, so the page left open reads it again; a page that
  marks the row stale is reloaded once, and a stale read isn't counted. A restarted server
  takes a lapsed row back within a second of answering, so the leg holds that off by a minute
  without touching the row: while the host is down it moves the store's wakes (the board's, due
  when the lease lapsed) to the restart plus one minute, and the server is served taking a silent
  request as interrupted after 5 minutes (the 4 down plus one), not one. Reading still starts
  as the server starts.

**Anti-game:** read the page, never the adapter, the test double or React state. Every read is
compared with the board's row. A row the board took back before the page could be read is CAN'T
TELL (`tell.over`), not PASS; so are no reads of the alive row.

**Model:** n/a. The server gets no model credential; Lead's turns woken by a task's
ending fail without one, and nothing here waits on them.

**Run:** `pnpm tsx goals/workstation-lab/tells-a-stopped-task-from-a-working-one/run.mts` (about
ten minutes; run on `main`, not on every PR).

**Controls** (each planted for the build, put back, and the pages rebuilt; each runs only the leg
it must fail). `task-clock` is planted in the lab's own clock (`packages/workstation/src/lib/task.ts`),
the others in the registry's `taskSignal` (`packages/ui/registry/components/task-signals.tsx`):
- `GOAL_CONTROL=task-clock`: the clock reads the task's own `startedAt`. Must FAIL clock (`clock:attempt`). (Until
  FIX-2395's task times reach `listTasks` rows the task's `startedAt` is absent, so the row shows
  no clock; after it, the clock counts the first attempt.)
- `GOAL_CONTROL=quiet-from-age`: quiet once `updatedAt` is 10 s old. Must FAIL alive (`alive:quiet`).
- `GOAL_CONTROL=never-quiet`: quiet is never shown. Must FAIL quiet (`quiet:quiet`).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-04 | 5f73870d (goal module before the quiet leg read from the server's first answer) | n/a, scripted coder | FAIL (control `task-clock`) | clock only: the retried row read `running`, no clock (rows carry no task-level `startedAt` before FIX-2395) |
| 2026-11-04 | 5f73870d + the same-port restart | n/a | FAIL (control `quiet-from-age`) | alive only: the live run read `quiet for 0m` 13 s into its one step, its lease renewed 6 times |
| 2026-11-04 | 5f73870d + the same-port restart, before the stale rule | n/a | FAIL (goal) | quiet: the one read after the restart was the stale panel's frozen `working · 4m 1s`; the board took the row back before the feed came back. Led to counting only fresh reads and reloading a stale page |
| 2026-11-04 | 46856a3c's module, pre-commit | n/a | FAIL (control `never-quiet`) | quiet only: 2 fresh reads (after one stale read and a reload) of a row lapsed by 125 s read `working · 4m 4s`; the board took it back 1.1 s after the server answered |
| 2026-11-04 | 46856a3c's module, pre-commit | n/a | PASS | clock 0 s against 1 s since the retry's run started, then 4 s; alive 79 reads over 237 s, all working, 6 lease deadlines; quiet `quiet for 4m` 0.6 s after the server answered (after a reload), lease lapsed 124 s before |
| 2026-11-04 | 46856a3c's module, pre-commit | n/a | FAIL (control `task-clock`) | clock only: the retried row read `running`, no clock |
| 2026-11-04 | c9d6f2d9 (the stale threshold only) | n/a | FAIL (control `never-quiet`) | quiet only, as it must; but the board still took the row back 0.9 s after the server answered: its own wake fires as the server starts. Led to holding the wakes |
| 2026-11-04 | 2d5b2b75 | n/a | FAIL (control `never-quiet`) | quiet only: 211 fresh reads of a row lapsed by up to 180 s read `working · 4m 3s` to `5m 0s`; the board took it back 57.7 s after the server answered |
| 2026-11-04 | 2d5b2b75 | n/a | PASS | clock 0 s against 1 s, then 4 s; alive 80 reads over 240 s, all working, 6 lease deadlines; quiet `quiet for 4m` 0.4 s after the server answered (after a reload), lease lapsed 126 s before |
| 2026-11-05 | e8c6a3e0 (the board read's stale gate) | n/a | PASS | clock 0 s against 1 s, then 4 s; alive 80 reads over 240 s, all working, 7 lease deadlines; quiet `quiet for 4m` 243 s after the kill, lease lapsed 126 s before |
| 2026-11-05 | e8c6a3e0 | n/a | FAIL (control `never-quiet`) | quiet only: 207 fresh reads of a row lapsed by up to 181 s read `working · …`, last `5m 0s` |
| 2026-11-07 | 9478c9ce (the lead renamed `teammates.lead`) | n/a | PASS | clock 0 s against 1 s since the retry's run started, then 4 s; alive 79 reads over 237 s, all working, 6 lease deadlines; quiet `quiet for 4m` 243 s after the kill (0.5 s after the server answered, after a reload), lease lapsed 124 s before |
| 2026-11-07 | 8f6629e4 (stored id `teammates.chief-of-staff` kept, name Lead) | n/a | PASS | clock 0 s against 1 s since the retry's run started, then 4 s; alive 79 reads over 237 s, all working, 6 lease deadlines; quiet `quiet for 4m` 243 s after the kill (0.5 s after the server answered, after a reload), lease lapsed 123 s before |
| 2026-11-17 | FIX-2629 closure branch | scripted | PASS | The filer is Chief of Staff, its name since `a5a7ab7e7c`; clock, alive and quiet legs as before |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | n/a | PASS | clock 0 s against 0 s, then 4 s; alive 80 reads over 240 s, all working, 6 lease deadlines; quiet `quiet for 4m` 248 s after the kill, 0.7 s after the server answered (after a reload), lease lapsed 131 s before. Red before: the card's words changed, the store moved into the folder, and nothing passed the stale threshold on |

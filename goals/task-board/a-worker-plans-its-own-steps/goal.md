# task-board › a worker's own steps are tasks for itself

**Issue:** FIX-3302 (epic FIX-3298), D2; first written for FIX-2076, whose plan ledger this replaces. Its spec's goal: `specs/issues/FIX-3302/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** a worker files its own steps as tasks for `"self"` on the board it files on. Each is stored under the worker's id, started by the board once its deps end (a delegate's task among them), and run in a session of its own. Filed from a task's turn, the steps are the task's children: the task waits on them and ends after the last, and `listTasks({ under })` reads the whole tree. Filed from a conversation's turn, with no task above them, the last step's ending wakes the conversation to answer.

**Input:** one in-process host on the real engine and a SQLite store, acted on over its HTTP router as one verified person (`goals/lib/client-actions`). Three workers on one goal-local `scripted` flow (turns run no model; each files what the run's script says, once, and answers a turn an ending woke with `FINAL`): `crew.desk` (delegates `crew.writer`, `crew.researcher`), `crew.writer` (delegate `crew.researcher`), `crew.researcher` (takes 1.5 s, answers a fact).

- **a**, from a task turn: the desk files a task for the writer; its turn files a research task for the researcher and two steps for itself, the second depending on the first and on the research; the first step's own turn files a step of its own (a third level).
- **b**, from a conversation turn: the writer's conversation files the same plan, with no task above it.
- **c**, a different shape from a conversation turn: one step, a research task, a step depending on the research, and a last step depending on both steps.

Held out: every filing's goal is stamped per run.

**Signal:** each failure is tagged `<leg>:<assertion>`.

- `a:tree` `listTasks_tasks({ under })` on the task reads its four rows: three levels with the task.
- `a:dep-after-delegate`, `b:…`, `c:…` the dependent step starts after the delegate's task ended.
- `a:claimed-once`, `b:…`, `c:…` every step is stored under the writer's id, on attempt 1, each in a session of its own (never the filer's).
- `a:parent-ends-last` the task reads `waiting` while its children are open, and ends after the last of them.
- `a:answers` the task's result is the turn its children's ending woke.
- `b:woken`, `c:woken` the conversation is woken once by its last step's ending; another step's ending is a line. A delegate's task's ending wakes it or not by the conversation's own policy, as it always has.
- `b:no-parent`, `c:no-parent` a step filed from a conversation turn has no parent.

**Anti-game:** every board read is the person's `listTasks_tasks` (and one `getTask_tasks` for the task's result), over the router; no key's spelling or private field is read. Times are the rows' own `startedAt` and `completedAt`. The turns' own record only says which endings woke a turn.

**Model:** n/a (scripted turns).

**Run:** `pnpm tsx goals/task-board/a-worker-plans-its-own-steps/run.mts`. `GOAL_LEGS=a,c` runs some legs. On demand only, never a CI gate.

**Controls:** `GOAL_CONTROL=deps-across` is the plan ledger's refusal as a scratch patch applied as the process loads (`goals/lib/module-patch.mts`): a step that depends on a delegate's task is refused `deps_across_ledgers`. Must FAIL **`a:dep-after-delegate`** and **`b:dep-after-delegate`**.

The legs before FIX-3302 (a real model planning three steps on the plan ledger, `steps-in-task-session` and the rest) are in the log below; that ledger is gone.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-10-21 | fix/FIX-2076, uncommitted goal | vercel:openai/gpt-5.4-mini | FAIL | first draft of the writer's instructions: it filed one step per turn and finished the rest in its answer; the instructions now say to file every step in one turn |
| 2026-10-21 | fix/FIX-2076, uncommitted goal | vercel:openai/gpt-5.4-mini | FAIL | a1: the first step's turn read the original task in its history and tried to file the step again; the step's brief now says it is running and not to file it again |
| 2026-10-21 | fix/FIX-2076, uncommitted goal | vercel:openai/gpt-5.4-mini | PASS | a1: 3 steps completed in order in the task session, codename "Velvet Beam" in every later step and the result; a2: 2 steps, "Lunar Veil"; one `work` request in the task session; no delegation row |
| 2026-10-21 | fix/FIX-2076, uncommitted goal | vercel:openai/gpt-5.4-mini | FAIL (control `no-plan`, expected) | a1: 0 steps; four rows on the conversation ledger for crew.writer (task sessions of itself); the task parked on them |
| 2026-10-23 | fix/FIX-2117 | vercel:openai/gpt-5.4-mini | PASS | FIX-2117: `listed` now checks the documented contract (`apps/docs/docs/workforce/delegating-work.md`, "Working in steps"; `packages/workforce/README.md`; `packages/workforce/test/any-worker-files.test.ts`): a worker with no delegate answers `no_delegation_board` from the app's `<tool>_tasks` actions, and its steps are read from the `plan` ledger. It used to want `listTasks_tasks` to list the steps, and failed on `main` reading `no_delegation_board` with every other assertion passing. a1: 3 steps, "Cloud Ledger"; a2: 2 steps, "Velvet Beacon"; the plan ledger read over the router held exactly those rows. Probes: the action answering another error, and a read of a ledger without the steps, each fail `listed` |
| 2026-10-24 | FIX-2087 closure round 5, 7b442e1ae + the anchor fix, uncommitted | vercel:openai/gpt-5.4-mini | FAIL (control `no-plan`, expected) | The patch matched nothing on 7b442e1ae: FIX-2159 added `answerAgain` to `board.planned(...)`. Re-anchored; `a1:steps-in-task-session` red again (0 steps) |
| 2026-12-18 | fix-3302-parent @ e55acd27ac | n/a (scripted) | PASS | Rewritten for steps filed for `self` on the board. a: `listTasks` under the task read 4 rows over three levels; the draft step started 30 ms after the research delegate's task ended; the task read running, waiting, done and answered FINAL. b: 2 steps, the dependent started 31 ms after the delegate ended, the conversation woken once by its last step. c: 3 steps, 23 ms, woken once |
| 2026-12-18 | fix-3302-parent @ e55acd27ac | n/a (scripted) | FAIL (control `deps-across`, expected) | A step may depend only on its own steps: a and b `dep-after-delegate` fail (the dependent step is refused), and `tree`, `claimed-once`, `parent-ends-last` and b `woken` follow from the missing step |

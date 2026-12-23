# task-board › a waiting task says why

**Issue:** FIX-3301 (epic FIX-3298). Its spec's goal: `specs/issues/FIX-3301/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** a task that isn't moving says so one way: its stored status is `waiting` and its holds say on what. A task about to run is `queued`, and the claim takes it. No row sits open with nothing to move it.

**Input:** a real flow run by `runAction` on the engine's stores, its board on the session. A scripted worker files and parks rows through the board's own calls, the way a worker's turn ends: one row per old way of saying "not moving" (the `held` status, and `keptOpenBy` `filed`, `suspended`, `person` and `steer`). A scripted model releases two held, unassigned rows through the `updateTask` tool a model is given (FIX-3111's repro): one where two workers could take it, one where one is left. Then a board pass claims what it can. The assignee names and the row ids are picked per run.

**Signal:** each failure is tagged `<assertion>`.

- `hold:<source>:<kind>`: each parked or held row reads `waiting` with the hold that says why (`board:release`, `board:children`, `board:suspended`, `suspension:approval`), and `hold:not-claimed` the claim leaves it.
- `view:status`: the task view's status equals the stored one, for every row. `view:on-you`: only the row stopped for a person reads *waiting on you*.
- `steer:queued`, `steer:claimed` (FIX-2860): a steer's turn leaves the row `queued` for the turn it owes, and the next claim takes it.
- `release:refused` (FIX-3111): with two workers to pick from, the release is refused `no_taker:` and the row stays `waiting`. `release:sole`: with one worker left, the release goes to it, and it runs.
- `every-row-moves`: every row ends `queued`, `running` in the hands of the claim that just took it, or `waiting` on an open hold.

**Anti-game:** every grade reads `listTasks`' answer as the model got it, and `taskView` of each row. Never the collection.

**Model:** n/a (model-free; the model turns are scripted).

**Run:** `pnpm tsx goals/task-board/a-waiting-task-says-why/run.mts`. On demand only, never a CI gate.

**Controls:** scratch patches to the code under test, applied as it loads (`goals/lib/module-patch.mts`), printed by the run, and refused when they never reached the code.

- `GOAL_CONTROL=steer-left-open`: today's `main`, where a steer's turn leaves the row `in_progress` with no lease and nothing that claims it. Must fail **`steer:claimed`**.
- `GOAL_CONTROL=release-ignores-roster`: today's `main`, where a release reads no roster. Must fail **`release:refused`**.

Today's `main` has no `parkTurn` and no `waiting` status, so the goal can't run there as written; the two controls put `main`'s behaviour back on this branch.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-18 | fix-3301-waiting-status, uncommitted | n/a | PASS | Rows: held, no-taker, filed, suspended waiting on `board:release`, `board:release`, `board:children`, `board:suspended`; person waiting on `suspension:approval`, the only row on you; steer and sole queued. The claim took steer and sole. The release with two workers: `no_taker:`, the row still waiting. The release with one: to that worker, running |
| 2026-12-18 | same | n/a | FAIL (control `steer-left-open`, as required) | `steer:queued` (reads running), `steer:claimed` (taken only the sole row), `every-row-moves` (steer running, not claimed) |
| 2026-12-18 | same | n/a | FAIL (control `release-ignores-roster`, as required) | `release:refused` (`{"ok":true}`, the row queued with no assignee), `release:sole` (running for no one) |

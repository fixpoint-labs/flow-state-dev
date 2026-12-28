# coder selection › a coding task runs on the coder that was picked

**Issue:** FIX-2883, the closure of epic FIX-2876. Its spec: `specs/issues/FIX-2883/SPEC.md`.

**Outcome:** a coding task runs through one flow and keeps what it started with: its coder, model, mode, review and plan session. Which coder runs is the task's assignee (FIX-3351); this goal grades what holds whichever it is.

**Input:** legs b and d run on the closure's own host (`host/host.mts`): the harness kit with three scripted harnesses under held-out ids (`alpha`; `planner`, a plan harness; `gamma`), each listing two models, and the modes `implement` and `answer`. Leg c runs on an in-process DevTeam Lab with scripted harnesses and a scripted coordinator (`legs/c.mts`). Nothing calls a model. The other rows are a child's own goal, run again here on the same commit (`rows.mts`).

**Signal:** each failure is tagged `<row>:`. An own row reads the run record the manager wrote and the report each scripted harness keeps of what it was handed. A stored task is read only where the row is about what is stored. A rolled-up row fails when the child's verdict names its signal, and can't tell when the child printed no verdict.

The rows, their legs and what each proves are in `rows.mts`. Own rows: b6s, b9 (`legs/b.mts`), c1, c3 (`legs/c.mts`) and d3, d6 (`legs/d.mts`).

**Anti-game:** no prompt names the coder a row expects. Each scripted harness answers under its own id and records its own access, model, checkout and resumed session, so a run on the wrong one can't pass.

**Model:** n/a: the host files through the conversation's filing action, and leg c's coordinator is scripted. The rolled-up child goals name their own.

**Run:** `pnpm tsx goals/coder-selection/runs-on-the-coder-that-was-picked/run.mts` · `GOAL_LEG=b|c|d` (a comma list) · `GOAL_OWN=1` grades the own rows only and runs no child goal. `rerun.mts` runs every child goal and the Lab goals that route coding work again (`GOAL_RERUN=<paths>` for some).

**Controls:** `GOAL_CONTROL=<name>`, a scratch patch applied as the code loads (`controls/patches.mts`, and FIX-2878's own list by its own names). Each must fail the row beside it.

| Control | Must fail |
|---|---|
| `live-mode` | b6s, c3 |
| `match-by-id` | b9 |
| `first-harness` | b9, c1 |
| `skip-failed-catalog` | d3 |
| `open-input`, `use-filer-workspace` | d6 |

b9 seeds the mismatch the run record can't make on its own: a plan task's record, copied under the key of a held task filed to an edit harness, must start a fresh session there, and that task's door must continue its own.

Rows graded until FIX-3351 and gone with what they graded: the conversation's Code with pick (a1 to a6, b1, b2, b7, d8), a lock (d2), the kit's default coder (d9), and the sweep of the epic's removals. Verdicts below that name them are from before it.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-07 | working tree on c66a33f0 | n/a | FAIL | `GOAL_LEG=b,d GOAL_OWN=1`. Every host row of legs b and d passes but two assertions, both one bug (FIX-3138): under a plan-harness pick the stored task holds no plan setting (`d1`), and a worker locked to that harness and to plan refuses the filing as one that "asked for false" (`d2`) |
| 2026-12-07 | working tree on c66a33f0 | n/a | FAIL (controls, as required) | Each of `kit-fallback`, `worker-only`, `re-resolve`, `door-takes-pick`, `live-mode`, `filer-plan`, `lock-on-meant-worker`, `lock-harness-only`, `no-lock`, `skip-failed-catalog`, `ignore-plan`, `no-root-default`, `empty-no-pick`, `trust-stored` failed its row on an assertion the plain run passes. `trust-metadata` added no failure |
| 2026-12-07 | `1838ae22` (run 2) | n/a | FAIL | `GOAL_OWN=1`, each leg. b and d: PASS, 30 assertions over 13 rows; d1 and d2 pass now that FIX-3138 is fixed. b with the strengthened b9: PASS, 14 assertions. a: PASS, 12 assertions over a2, a3, a6 (the composer read "Code with Codex, codex-m2, ready" after a reload). c: FAIL on c1's hire half only (FIX-3142): a person's task for a coder hired on beta is refused `harness_locked`, and no Shift Manager screen sets Code with. c1's default half, c2 and c3 pass |
| 2026-12-07 | `1838ae22` (run 2) | n/a | FAIL (controls, as required) | `trust-metadata` d1 (3 assertions), `match-by-id` b9, `open-input` d6, `use-filer-workspace` d6 (its cwd assertion too), `accept-any-fields` a6 and a2, `text-line` a2, `own-coder-flow` c1, `lock-on-meant-worker` d2, `lock-harness-only` d2, `no-lock` d2 and d9. `filer-plan` now passes d1 and is dropped from it (see above). The other run-1 controls are carried forward from run 1, not re-run |
| 2026-12-07 | `1838ae22` (run 2) | per child | re-run | Child goals: `a-task-runs-on-its-own-coder` PASS (48 assertions), `its-coder-is-the-shared-flow` PASS, `a-task-fits-its-flow` PASS, `code-with-reaches-the-task` PASS (3 runs), `routes-only-to-ready-harnesses` PASS. `a-run-keeps-its-key-across-the-rename` was deleted when the epic was amended to abandon the old run key; `one-default-picks-the-coder` never landed (a3 grades its one default). Lab goals: `it-codes-in-the-projects-repository`, `it-opens-a-lab` and `it-works-out-the-coder-and-project-itself` PASS once their board reads moved to the per-session boards; `it-names-the-project-a-coders-task-works-in` FAIL on its older routing red. `sweep.mts` PASS; the coverage check PASS, 32 rows over 90 clauses |
| 2026-12-09 | `d3c23f73` (run 3) | n/a | PASS | `GOAL_OWN=1`, all four legs in one pass: 55 assertions over 19 rows. c1's hire half passes now that FIX-3142 is merged (a person's board assignment to a coder hired on beta runs on beta). d2 and d9 are retargeted to the rule FIX-3142 changed: a person's assignment to a locked coder is the pick; a model's filing and a held `updateTask` move onto a locked worker are still refused naming both. c1 also grades a scripted coordinator model's filing for the hired coder: refused, nothing runs |
| 2026-12-09 | `d3c23f73` (run 3) | n/a | FAIL (controls, as required) | Each of `no-lock` (d2, d9), `lock-on-meant-worker` (d2), `lock-harness-only` (d2), `assignment-not-a-pick` (c1, d2, d9), `model-takes-lock` (c1, d2, d9), `empty-no-pick` (d9, d1, d2, d3), `trust-metadata` (d1), `kit-fallback` (b1), `worker-only`, `re-resolve`, `door-takes-pick`, `live-mode`, `match-by-id`, `own-coder-flow` (c1), `text-line`, `accept-any-fields`, `skip-failed-catalog`, `ignore-plan`, `open-input`, `use-filer-workspace`, `no-root-default` and `trust-stored` failed its row. Two controls were stale and rebuilt: `empty-no-pick` named a line FIX-3142 changed, and `kit-fallback` failed on a `ReferenceError` (`defaultPlan` was never in scope), not on the child running on the kit's default |
| 2026-12-09 | `d3c23f73` (run 3) | per child | re-run | Child goals `a-task-runs-on-its-own-coder`, `its-coder-is-the-shared-flow`, `a-task-fits-its-flow`, `code-with-reaches-the-task` and `routes-only-to-ready-harnesses` PASS; Lab goals `it-codes-in-the-projects-repository`, `it-opens-a-lab` and `it-works-out-the-coder-and-project-itself` PASS. `it-names-the-project-a-coders-task-works-in` FAILs the same way on the epic base `4df895a1`: its routing never takes a coordinator turn there either (older red, out of scope). `sweep.mts` PASS; coverage check PASS (32 rows over 90 clauses, 16 closure-owned controls, 4 superseded child assertions) and FAIL under `--control` |
| 2026-12-23 | FIX-3351, before its PR | n/a | PASS | `GOAL_OWN=1`, legs b, c and d: 18 assertions over 6 rows. Controls FAILED as required: `live-mode`, `match-by-id`, `skip-failed-catalog`, `open-input`, `use-filer-workspace`, `first-harness` |

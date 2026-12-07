# coder selection › a coding task runs on the coder that was picked

**Issue:** FIX-2883, the closure of epic FIX-2876. Its spec: `specs/issues/FIX-2883/SPEC.md`.

**Outcome:** a coding task runs on the coder the conversation picked, through one flow. A run keeps its coder for its whole life. Only the server picks, and every refusal has a name.

**Input:** legs b and d run on the closure's own host (`host/host.mts`): the harness kit with four scripted harnesses under held-out ids (`alpha`, the default; `beta`; `planner`, a plan harness; `gamma`), each listing two models, and the modes `implement` and `answer`. Nothing in it calls a model. The other rows are a child's own goal, run again here on the same commit (`rows.mts`).

**Signal:** each failure is tagged `<row>:`. A host row reads the run record the manager wrote and the report each scripted harness keeps of what it was handed. A stored task is read only where the row is about what is stored. A rolled-up row fails when the child's verdict names its signal, and can't tell when the child printed no verdict.

The rows, their legs and what each proves are in `rows.mts`. Host rows: b1, b3, b6s, b7, b9 (`legs/b.mts`) and d1, d2, d3, d4, d6, d8, d9, d10 (`legs/d.mts`).

**Anti-game:** no worker file and no prompt names the coder a row expects. Each scripted harness answers under its own id and records its own access, model, checkout and resumed session, so a run on the wrong one can't pass.

**Model:** n/a for legs b and d. The rolled-up child goals name their own.

**Run:** `pnpm tsx goals/coder-selection/runs-on-the-coder-that-was-picked/run.mts` · `GOAL_LEG=a|b|c|d` (a comma list) · `GOAL_OWN=1` grades the host rows only and runs no child goal.

**Controls:** `GOAL_CONTROL=<name>`, a scratch patch applied as the code loads (`controls/patches.mts`, and FIX-2878's own list by its own names). Each must fail the row beside it.

| Control | Must fail |
|---|---|
| `kit-fallback`, `worker-only` | b1 |
| `re-resolve` | b3 |
| `door-takes-pick` | b3, b7 |
| `live-mode` | b6s |
| `filer-plan`, `trust-metadata` | d1 |
| `lock-on-meant-worker`, `lock-harness-only`, `no-lock` | d2 |
| `skip-failed-catalog` | d3 |
| `ignore-plan` | d4 |
| `no-root-default` | d8 |
| `empty-no-pick` | d9 |
| `trust-stored` | d10 |

**Not built:** leg a's own rows (a2's composer after a reload in a browser, a3's one default), `rerun.mts`, `sweep.mts`, and the controls `match-by-id`, `own-coder-flow`, `accept-any-fields`, `open-input` and `use-filer-workspace`. b9's mismatch can't be made on this host: one run record decides a task's harness and its session together, so no stored task continues a plan session on another harness. `trust-metadata` does not turn d1 red on this host yet.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-07 | working tree on c66a33f0 | n/a | FAIL | `GOAL_LEG=b,d GOAL_OWN=1`. Every host row of legs b and d passes but two assertions, both one bug (FIX-3138): under a plan-harness pick the stored task holds no plan setting (`d1`), and a worker locked to that harness and to plan refuses the filing as one that "asked for false" (`d2`) |
| 2026-12-07 | working tree on c66a33f0 | n/a | FAIL (controls, as required) | Each of `kit-fallback`, `worker-only`, `re-resolve`, `door-takes-pick`, `live-mode`, `filer-plan`, `lock-on-meant-worker`, `lock-harness-only`, `no-lock`, `skip-failed-catalog`, `ignore-plan`, `no-root-default`, `empty-no-pick`, `trust-stored` failed its row on an assertion the plain run passes. `trust-metadata` added no failure |

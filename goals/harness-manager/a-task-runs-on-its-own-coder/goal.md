# harness-manager › a task runs on its own coder

**Issue:** FIX-2878 (epic FIX-2876)

**Outcome:** a coding task runs on the coder it is assigned to: that coder's agent, on the model the task names or the agent's default, in the task's mode. It is settled once, at the first claim, and kept for the task's whole life. Anything the coder can't do is refused by name.

**Input:** a real `createFlowState` host on the harness kit and workforce, filing from Lead's conversation through the router. Three scripted harnesses (`harnessStub`) under different ids, all reporting one source (`harness-manager/stub`): `alpha`, which names no default model and whose list marks one that moves between attempts; `beta`; and `planner`, read-only (in Postcheck, one whose vendor limit failed, so it writes). Two modes, `implement` (needs `issue`) and `answer`, the default changing to `implement` on a redeploy. Workers: a coder on each of `alpha` and `beta`, the second's file naming `alpha` after the redeploy; a reviewer on `alpha` whose `review:` turns on there; and a coder on `planner`.

**Signal:** each failure is tagged `<Signal>:<assertion>`.

- **Coder**: a run on worker a (alpha) files a task to worker b (beta), and it runs on beta, frozen on its run record with plan false; a filing from the conversation to b, and a held task moved from a to b, run on beta too.
- **Freeze**: after b's file names `alpha`, a task claimed on beta keeps it, for a line typed in its session and for a retry. A fresh task on b runs on alpha.
- **Model**: a model alpha lists runs, and is frozen; one it doesn't list is refused at filing, naming those it does.
- **Default**: claimed again after alpha's listed default moved to `alpha-m2`, a task naming no model runs the `alpha-m1` its first claim froze; a fresh task runs `alpha-m2`.
- **Review**: claimed again after its worker's `review:` turned on, a task completes with the review its first claim froze; a fresh task on that worker waits for review.
- **Outdated**: a task with no filing stamp, as an earlier build stored it, is refused at its claim by name, and nothing runs.
- **Refused**: a filing or an update sending `harness`, `plan` or `harnessFeature` is refused by name, and nothing is filed.
- **Plan**: a task for the coder on `planner` runs there read-only and freezes plan true.
- **Postcheck**: a plan run that writes a file, switches its branch or moves its branch fails by name; one during which another task branches and git fetches and packs passes.
- **Resume**: a finished run whose record lost its frozen settings refuses a door line by name (`ran before its coder was recorded with it`); claimed again, it starts a fresh session.
- **Mode**: modes `review`, `constructor` and `toString` are refused at filing, naming the registered modes; `implement` with no `issue` is refused naming `issue`; a task filed (held) while the default was `answer`, and one claimed in `answer`, both run `answer` after the default became `implement`; with an `implement` default a no-mode filing with no issue is refused; a held `implement` task whose mode then requires `project` is refused at claim naming it; the child above, which names an issue and no mode, runs `answer`.
- **Mode update**: before the first claim, `updateTask` to an unregistered mode, or to `implement` without `issue`, is refused with that code; after the first claim, an update to `implement` leaves the next claim on the frozen `answer`.

**Anti-game:** every grade reads the run record the manager wrote, the report each scripted harness keeps of what it was handed (harness, model, access, resumed session, prompt), or the board's rows for a task's status, error and count. Never the task's stored input, never the `harness` action's answer. A refusal at filing is the filing's refusal: its words are read there, and "nothing filed" from the board's rows.

**Model:** none. Lead's conversation turns that answer a settled task call its default model and fail with no provider; nothing graded reads them.

**Run:** `pnpm tsx goals/harness-manager/a-task-runs-on-its-own-coder/run.mts`

**Controls:** `GOAL_CONTROL=<name>` runs the file again with one scratch patch (`./controls.mts`, through `goals/lib/module-patch.mts`); nothing is written to the checkout, and a patch that no longer finds its target is its own verdict. Each must FAIL the signal named:

| Control | Defeats | Must FAIL |
|---|---|---|
| `first-harness` | every task runs on the first agent filled | Coder, Plan |
| `accept-fields` | a write sending `harness`, `plan` or `harnessFeature` is taken | Refused |
| `unchecked-model` | an unlisted model is filed | Model |
| `ignore-model` | the model a task names never reaches its run | Model |
| `claim-re-resolves` | each claim settles its task again | Freeze, Default, Review |
| `re-resolve` | a session line re-reads its worker | Freeze |
| `null-default` | a task with no model freezes none | Default |
| `live-review` | each claim reads the worker's `review:` now | Review |
| `trust-stored` | an unstamped task is read as if it were stamped | Outdated |
| `no-postcheck` | a plan run's writes are never checked | Postcheck |
| `unscoped-postcheck` | the check reads every ref in the repository | Postcheck |
| `match-by-source` | a pre-freeze session is resumed and talked to | Resume |
| `unchecked-mode` | a filing's mode is not checked | Mode |
| `live-mode` | each claim runs the app's current default | Mode |
| `claim-default` | the default is read at claim, not written at filing | Mode |
| `no-claim-requires` | the claim doesn't re-check `requires` | Mode |
| `raw-mode-requires` | `requires` is skipped for a filing naming no mode | Mode |
| `issue-is-implement` | a filing naming an issue is taken as feature work | Mode |
| `inherited-key-mode` | the mode lookup reaches the prototype | Mode |
| `unchecked-update` | an edit is written unchecked | Mode update |

Each control's exact assertions, and the co-failures outside its signal it may also turn red, are `GRADES` in `./controls.mts`; anything else red breaks the control.

**Not built here:** Freeze's steer and message legs. A message is sent only from a worker's model turn (`sendMessage`), which has no model-free door; the coder-selection closure grades a steer (its b6s).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-02 | `fix/fix-2878-p5`, on 95c7544 | none | **PASS** | 58 assertions over 16 signals. Every control above FAILED its signal first (matrix in the PR) |
| 2026-12-02 | `claude/project-thread-27luk9`, on 7d66b656c | none | **PASS** | 48 assertions over 15 signals, after the stored `harnessFeature` read was removed: Legacy feature and its controls dropped, `trust-stored` retargeted, `lock-before-legacy` renamed `lock-reads-row`. All 23 controls FAILED their signal |
| 2026-12-23 | FIX-3351, before its PR | none | **PASS** | Rewritten with the change that made each coder run one agent: the pick, the inherited settings, the kit default and the locks are gone, so Inherit, No-pick, Order, Lock, Mode lock, Legacy and Legacy write give way to Coder, Model, Refused and Outdated. 41 assertions over 12 signals; all 20 controls above FAILED their signal |

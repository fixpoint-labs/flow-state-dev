# harness-manager › a task runs on its own coder

**Issue:** FIX-2878 (epic FIX-2876)

**Outcome:** A coding run uses exactly the harness, model, plan setting and mode its task carries, decided once at its first claim and kept for its whole life, and anything it would not run is refused by name instead of swapped.

**Input:** a real `createFlowState` host on the harness kit and workforce, filing from Lead's conversation through the router. Three scripted harnesses (`harnessStub`) under different ids, all reporting one source (`harness-manager/stub`): `alpha`, the kit's default, which names no default model and whose list marks one that moves between attempts; `beta`; and `planner`, read-only (in the Postcheck leg, one whose vendor limit failed, so it writes). Shift Manager's two modes, `implement` (needs `issue`) and `answer`, the default changing to `implement` on a redeploy. Workers: two coders on `alpha` and `beta`, one with no `harness:`, one locked to `beta`, one locked to mode `answer`, one whose `review:` turns on at the redeploy, two locked to `grok-5` at different params. Rows in today's shape (no stamp) carrying `harness`.

**Signal:** each failure is tagged `<Signal>:<assertion>`.

- **Inherit**: a run on worker a (alpha) files a task to worker b (own `harness: beta`), its input naming `beta`. The child's report names worker b, alpha and alpha's frozen model; its run record freezes alpha, that model and plan false.
- **Freeze**: a line typed in the child's session runs on alpha, though b's own harness is beta.
- **Default**: claimed again after alpha's listed default moved to `alpha-m2`, a task runs the `alpha-m1` its first claim froze; a fresh task runs `alpha-m2`.
- **Review**: claimed again after its worker's `review:` turned on, a task completes with the review its first claim froze; a fresh task on that worker waits for review.
- **Order**: an unstamped task with nothing on it, to a worker with no `harness:`, runs on the kit's `defaultHarness`.
- **Legacy**: an unstamped row with `input.harness: beta` and a model, claimed by worker a, runs on alpha.
- **Plan**: on the read-only default, a filer's `plan: false` at filing, on `updateTask`, and on the stored row each still run as a plan run (`read-only`, frozen plan true); `plan: true` on alpha fails the claim with `plan_unsupported`, and nothing runs.
- **Lock**: a held task for alpha moved onto a worker locked to beta is refused at the move, naming both and what to do, and stays on alpha; a stored task moved onto it is refused at claim; a lock on `grok-5` at high effort refuses the same id at low, and a lock on the exact selection takes it.
- **Postcheck**: a plan run that writes a file, switches to a branch of its own, or commits on its branch fails, naming the file or the ref; one during which origin moves, the shared repository fetches it, another task makes a branch there and `gc` runs, passes.
- **Resume**: a finished run whose record lost its frozen settings refuses a door line by name (`ran before its coder was recorded with it`); claimed again, it starts a fresh session.
- **No-pick**: a no-pick filing to worker b lands on b and runs alpha on its default model, plan false; a user's assignment to the worker locked to beta is the pick and runs beta.
- **Mode**: modes `review`, `constructor` and `toString` are refused at filing, naming the registered modes; `implement` with no `issue` is refused naming `issue`; a task filed (held) while the default was `answer`, and one claimed in `answer`, both run `answer` after the default became `implement`; with an `implement` default a no-mode filing with no issue is refused; a held `implement` task whose mode then requires `project` is refused at claim naming it; the child above runs `answer`, not its parent's `implement`.
- **Mode lock**: `implement` to the worker locked to `answer` is refused with `mode_locked`, naming both; a no-mode filing there is accepted while the default is `answer` and refused once it is `implement`; a stored `implement` task moved onto it is refused at claim.
- **Legacy write**: filings that send `harnessFeature` (with no mode, and with `mode: "answer"` to the locked worker) are refused with `legacy_marker` and nothing is filed; an `updateTask` sending it is refused, and the task still runs `answer`.
- **Mode update**: before the first claim, `updateTask` to an unregistered mode, to `implement` without `issue`, or against the lock is refused with that code; after the first claim, an update to `implement` leaves the next claim on the frozen `answer`.

**Anti-game:** every grade reads the run record the manager wrote, the report each scripted harness keeps of what it was handed (harness, model, access, resumed session, prompt), or the board's rows for a task's status, error and count. Never the task's stored input, never the `harness` action's answer. A refusal at filing is the filing's refusal: its words are read there, and "nothing filed" from the board's rows.

**Model:** none. Lead's conversation turns that answer a settled task call its default model and fail with no provider; nothing graded reads them.

**Run:** `pnpm tsx goals/harness-manager/a-task-runs-on-its-own-coder/run.mts`

**Controls:** `GOAL_CONTROL=<name>` runs the file again with one scratch patch (`./controls.mts`, through `goals/lib/module-patch.mts`); nothing is written to the checkout, and a patch that no longer finds its target is its own verdict. Each must FAIL the signal named:

| Control | Defeats | Must FAIL |
|---|---|---|
| `worker-only` | a filing from inside a run carries nothing | Inherit |
| `re-resolve` | a session line re-reads its worker | Freeze |
| `null-default` | a task with no model freezes none | Default |
| `live-review` | each claim reads the worker's `review:` now | Review |
| `trust-stored` | an unstamped row's run settings are honoured | Legacy |
| `filer-plan` | the task's `plan` decides, not the harness | Plan |
| `no-lock` | no lock is read | Lock |
| `lock-by-reference` | a locked model compares by reference | Lock |
| `no-postcheck` | a plan run's writes are never checked | Postcheck |
| `unscoped-postcheck` | the check reads every ref in the repository | Postcheck |
| `match-by-source` | a pre-freeze session is resumed and talked to | Resume |
| `unchecked-mode` | a filing's mode is not checked | Mode |
| `live-mode` | each claim runs the app's current default | Mode |
| `claim-default` | the default is read at claim, not written at filing | Mode |
| `no-claim-requires` | the claim doesn't re-check `requires` | Mode |
| `raw-mode-requires` | `requires` is skipped for a filing naming no mode | Mode |
| `inherit-mode` | a child takes its parent's mode | Mode |
| `inherited-key-mode` | the mode lookup reaches the prototype | Mode |
| `raw-mode-lock` | the lock compares the raw `input.mode` | Mode lock |
| `no-mode-lock` | a lock's mode is never compared | Mode lock |
| `lock-reads-row` | the claim's lock reads the stored row, not the mode it resolved | Mode lock |
| `accept-legacy-write` | a write sending `harnessFeature` is taken | Legacy write |
| `unchecked-update` | an edit is written unchecked | Mode update |

Each control's exact assertions, and the co-failures outside its signal it may also turn red (a lock off also lets a mode through, say), are `GRADES` in `./controls.mts`; anything else red breaks the control.

**Not built here:**

- `server-assignee` (the spec's No-pick control, a server rewrite of a no-pick filing's worker): the shipped code has no such rewrite and no seam to add one but a new production hook. Its landing half (the filer's worker, not rewritten) is graded straight.
- Freeze's steer and message legs: a message is sent only from a worker's model turn (`sendMessage`, which spends the turn's budget), and a steer turn runs only for a task woken from a pull-request wait; neither has a model-free door. Both read the frozen settings through the same paths a retry (Default, Review, Mode) and a door line already grade.
- A stored unstamped `harnessFeature` row is refused at claim with `legacy_marker`, so nothing runs. `packages/harness-manager/test/coding-task-input.spec.ts` ("a row stored before this change, at its claim") grades it; this goal grades only the write half (Legacy write).
- Today's `main` as a baseline: p1–p4 are merged, so the controls are the red state.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-02 | `fix/fix-2878-p5`, on 95c7544 | none | **PASS** | 58 assertions over 16 signals. Every control above FAILED its signal first (matrix in the PR) |
| 2026-12-02 | `claude/project-thread-27luk9`, on 7d66b656c | none | **PASS** | 48 assertions over 15 signals, after the stored `harnessFeature` read was removed: Legacy feature and its controls dropped, `trust-stored` retargeted, `lock-before-legacy` renamed `lock-reads-row`. All 23 controls FAILED their signal |

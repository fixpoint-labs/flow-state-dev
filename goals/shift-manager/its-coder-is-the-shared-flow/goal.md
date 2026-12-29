# shift-manager › its coder is the shared flow

**Issue:** FIX-2877 (epic FIX-2876), leg b of its goal check. Its spec's goal: `specs/issues/FIX-2877/SPEC.md` → "The goal, and how we'll know it's met".

**Outcome:** Shift Manager's coder is the harness kit's `coder` flow, and one value picks the agent its own coders run on: changing the Lab's `coderHarness` changes the agent that runs, with nothing else edited. The readiness view and the coder accept the same harness ids.

**Input:** the DevTeam Lab (`openLab`) on a projects workspace with one project (a scratch bare repository), filled with two scripted harness values under the held-out ids in `fixtures/input.json`. The Lab is opened once with each id as `coderHarness`. The coordinator's judgment is scripted: the held-out message is filed once, as `createTask` for `eng.coder`, whose `WORKER.md` names no harness. Any two distinct ids pass the same way.

**Signal:** each failure is tagged `b:<assertion>`. What ran is read from each scripted agent's own run log, the stored task (found by its filer session) and the run's own session. Nothing is read from a reply.

- `b:ran-on-its-harness`: for each id as `coderHarness`, the task completes with that agent's answer, and only that agent ran.
- `b:coder-flow-run`: the run's session belongs to the kit's `coder` flow, and the kit's `harness` read in that session answers the same id.
- `b:readiness-equals-coder`: the readiness view lists exactly the ids the coder runs, in order.
- `b:hire-refused`: a hire of a `coder` worker naming an id outside them is refused, and the refusal names exactly the readiness ids.

The spec's signal reads "the run record names that harness". A run record names its harness only by the vendor `source` its handle reports, and both scripted values report the same one (`harness-manager/stub`). So this goal reads the harness from the agent that ran and from the coder session's own `harness` read instead.

**Anti-game:** no worker file and no prompt names a harness. The id reaches the coder only through `openLab({ coderHarness })`, which writes it as `harness:` on each of the Lab's own coders that names none. Each scripted agent answers with its own id, so a run on the wrong one can't pass `b:ran-on-its-harness`.

**Model:** n/a (model-free: scripted judgment, scripted harnesses).

**Run:** `pnpm tsx goals/shift-manager/its-coder-is-the-shared-flow/run.mts`.

**Controls** (`--list` prints them): a scratch patch the goal DSL applies as the code loads, printed by the run, and refused when it never reached the code.

- `GOAL_CONTROL=start-ignored`: the Lab's coders run on the first harness filled, whatever `coderHarness` says (`packages/shift-manager/teams/devteam/host.mts`). Must fail **`b:ran-on-its-harness`**; `b:coder-flow-run` goes red with it (the run reports the harness it ran on).
- `main` before FIX-2877 (Shift Manager's own coding flow) can't be opened in this goal's shape, because its `openLab` takes a slot, not harness values. Its counterpart is `packages/shift-manager/test/devteam-coder-is-the-kit.test.ts` built in main's shape. Run on main's fork, it failed the kit read: `Flow "coder" does not define action "harness"`, the `b:coder-flow-run` signal. Main's readiness view also listed only the harnesses passed as `harnessValues`, separate from the coder's.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-24 | fix/fix-2877-p4 (working tree on 1d3f0b94f) | n/a | PASS | With `defaultHarness` `alder`, then `birch`, eng.coder (no harness line) ran its task on that id only, in a `coder` session reporting it. Readiness listed [alder, birch], and a hire on `windsurf` was refused naming exactly those |
| 2026-11-24 | fix/fix-2877-p4 (working tree on 1d3f0b94f) | n/a | FAIL (control, as required) | `default-ignored`: `b:ran-on-default` (with `birch` as the default the task ran on `alder`) and `b:coder-flow-run` |
| 2026-12-07 | working tree on c66a33f0 (FIX-2883 closure run) | n/a | PASS | Check updated to follow `main`: tasks are read from the session boards, the refusal's harness ids are read once each (a lock now lists them a second time), and the control's patch follows the kit's default as it is written today. Same grades as before |
| 2026-12-07 | working tree on c66a33f0 (FIX-2883 closure run) | n/a | FAIL (control, as required) | `default-ignored`: `b:ran-on-default` |
| 2026-12-23 | FIX-3351, before its PR | n/a | PASS | The Lab started with `coderHarness` `alder`, then `birch`: the task ran on that one only |
| 2026-12-23 | FIX-3351, before its PR | n/a | FAIL (control, as required) | `start-ignored` |

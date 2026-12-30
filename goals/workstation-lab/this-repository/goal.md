# workstation-lab › This repository runs Workstation from its own `.flow-state/`

**Issue:** FIX-3170 (epic FIX-3151). Spec: `specs/issues/FIX-3170/`, *How we verify*.

**Outcome:** this repository runs Workstation on itself from a committed `.flow-state/`, as any repository would, and every way of starting it by hand in a checkout opens that one folder.

**Input:** a clone of this repository at HEAD (`git clone --local`), so the committed files are the ones under test and the developer's own checkout, store and trust record are never touched; a scratch home whose `settings.json` → `workstation` names the user. The clone's root `.env.local` holds one made-up key for leg *f*.

**Signal:** the real `flow-state` command (`packages/workstation/bin/flow-state.mjs`) and the clone's own `dev` script; no model is called, and coding workers are on the scripted harness (`GOAL_HARNESS=stub`).

- *a* (a fresh clone): `flow-state start <clone>`, run from the scratch parent (not inside the clone), opens it with no step first: the banner reads `Folder: <clone>  (named)` and the store is at `<clone>/.flow-state/data/workstation/workstation.sqlite`. Then `flow-state init <clone> --trust` exits 0 and `git status --porcelain` is empty. The root holds no old-layout path: the app kit's `oldLayoutProblem` with Workstation's own list finds none (FIX-3199's R3).
- *b* (the root, no folder named): `flow-state start` run in the clone's root reads `Folder: <clone>  (this folder has .flow-state/settings.json)`; the app context (`lab-context` → `context`) lists the committed `setup` and `checks`.
- *c* (the dev script): `pnpm run dev` in the clone's `packages/workstation` (the clone's own script, with the checkout's installed packages linked in) keeps its data under the root's `.flow-state/data/workstation/` and makes no `packages/workstation/.flow-state/`.
- *f* (fsdev at the root): before the root is trusted, `fsdev run` in it says the same with the committed folder as without it, and skips the root's `.env.local`; after `flow-state init --trust`, it reads it. The super app half of the spec's leg *f* is FIX-3199's goal check, which opens a clone's root through the super app.

**Anti-game:** reads the banner, the files on disk, `git status` and the served view; never a resolver's return. The processes get the goal's own home.

**Model:** n/a.

**Run:** `pnpm tsx goals/workstation-lab/this-repository/run.mts`, on a committed HEAD, with the pages built (`pnpm --filter @flow-state-dev/workstation exec vite build`). Rerun with it, required for FIX-3170's sign-off, the two goals this folder touches (the spec's leg *d*): `goals/workstation-lab/runs-from-its-folder/` and `goals/app-kit/a-plugin-section-in-workstation/` (needs a Chromium). The spec's leg *e*, the one-shot `specs/issues/FIX-3170/poc/old-ways/sweep.sh`, is run once and its result kept in the verdict log.

**Controls:**

- `GOAL_CONTROL=no-folder`: deletes the clone's `.flow-state/settings.json`. Must FAIL on `a:opens` (`start <clone>` refuses it) and `b:commands`; `a:clean` may go red with them (init writes the folder). Today's `main` fails *a* and *b*.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-12 | 77592e8ad1 | n/a | PASS | a–f pass. d: runs-from-its-folder PASS, a-plugin-tab-in-teammates PASS (Chromium from a local pool). Sweep: 36 files, none this issue's |
| 2026-12-12 | 77592e8ad1 | n/a | FAIL (expected) | `GOAL_CONTROL=no-folder` (with `GOAL_SKIP_D=1`): *a:opens* (not a Teammates folder yet), *b:commands* (setup null, checks []) |
| 2026-12-12 | 78e1611 | n/a | sweep (leg *e*) | `sweep.sh`: exit 0, 36 files, every one classified, none `fix-3170` (5 FIX-3199, 23 release-docs, 8 the refusal) |
| 2026-12-12 | 946b25d26f | n/a | PASS | a, b, c, f pass on the shared host helpers |
| 2026-12-12 | 946b25d26f | n/a | FAIL (expected) | `GOAL_CONTROL=no-folder`: *a:opens*, *a:clean*, *b:commands* |
| 2026-12-12 | 9749bbb1bd | n/a | PASS | a (run from the scratch parent, the clone named), b, c, f pass |
| 2026-12-12 | 9749bbb1bd | n/a | FAIL (expected) | `GOAL_CONTROL=no-folder`: *a:opens*, *a:clean*, *b:commands* |

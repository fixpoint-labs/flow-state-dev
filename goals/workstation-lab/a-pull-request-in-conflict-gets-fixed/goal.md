# workstation-lab › a pull request in conflict gets fixed

**Issue:** FIX-3523 (epic FIX-3435)

**Outcome:** When someone else's merge leaves a task's pull request in conflict, the task's sheet says
so ahead of everything else, and the task resolves it and pushes, with nothing pressed.

**Input:** `fixtures/input.json`: the workers, the user and one task's words. The pull request's title
and branch, the file in conflict, what main's side says and the reviewer are drawn at random on every
run, so any others must pass too.

**Signal:** Workstation's own host (`goals/lib/pull-requests`) over pages built here, in a real
Chromium. The scripted GitHub (`goals/lib/scripted-github.mts`) asks git whether the branch merges, and
sends nothing when that changes, as GitHub does. The host hears it by its own poll.

- **a** A reviewer asks for changes and the task waits on its pull request (**a:waits**). Someone
  commits to the same file on main. The badge moves from *Changes requested* to *Merge conflicts*
  with nothing pressed (**a:badge**), and its panel says so (**a:panel**).
- **b** The pull request's branch gets a new commit that merges cleanly (**b:fixed**). The badge is back
  at *Changes requested* (**b:badge**), the task waits again (**b:waits-again**), and two polls later
  only one run resolved it (**b:once**).
- **c** The task is cancelled (**c:cancelled**) and main conflicts again. The badge says so
  (**c:badge**), and nothing is pushed (**c:left-alone**).

**Anti-game:** graded on the words the page draws, and on the branch in the bare repository by git's own
merge, never on a stored record or what a run said. The badge is read before the page is pressed.

**The changes to the host:** its poll runs each minute, not each five. The scripted coder takes 20
seconds to start its fix, so a page can be read before it.

**Model:** n/a. The coder is scripted: that it's woken, by which words, in the same session and
branch, is proven here, and not how well a real coding agent resolves a conflict.

**In a cloud thread**, set `GOAL_RESOLVE=commit`. The `git` there is a wrapper that can't read a merge's
own changes, so the harness refuses to settle any run that made a merge commit. The scripted coder then
clears the conflict in an ordinary commit. How a merge commit settles is tested in
`packages/harness-manager/test/flow-state-settlement.spec.ts`.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-pull-request-in-conflict-gets-fixed/run.mts`
(unset `FSDEV_*` first; about fifteen minutes). It needs Workstation's packages built.

**Control** (legs a and b): `GOAL_CONTROL=unheard`: the poll reads the conflict and tells nobody. Must
fail `a:badge` and `b:fixed`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-01 | on a11edb186 | n/a | PASS a, b, c | Cloud thread, `GOAL_RESOLVE=commit`: no merge commit was made in this run. |
| 2027-01-01 | 5e7f3bfd6 | n/a | CONTROL HELD `unheard` | Failed `a:badge`, `b:fixed`; also red `b:badge`, `b:once`. Cloud thread, `GOAL_RESOLVE=commit`. |

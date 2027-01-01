# workstation-lab › a pull request outlives its tasks

**Issue:** FIX-3484 (epic FIX-3435)

**Outcome:** From any task that worked on a pull request, its sheet says how that pull request stands
on GitHub, also after the task is cancelled.

**Input:** `fixtures/input.json`: the workers, the user and one task's words. The checks' names, the
pull requests' titles and branches, and the reviewer are drawn at random on every run, so any others
must pass too.

**Signal:** Workstation's own host (`goals/lib/pull-requests`) over pages built here, in a real
Chromium. A scripted coder runs `gh pr create` itself against a scripted GitHub
(`goals/lib/scripted-github.mts`), which the host hears by its own poll.

- **a** A check fails and a reviewer asks for changes. With nothing pressed, the badge says *Checks
  failing* (**a:badge**). Its panel has GitHub's title and link, *Open* and *Failing* (**a:panel**),
  and names the reviewer (**a:reviewer**).
- **b** A second task, in another conversation, runs in a session of its own (**b:two-sessions**). Its
  sheet's badge and panel say the same (**b:badge**, **b:panel**).
- **c** Both tasks are cancelled (**c:cancelled**), and both badges are still there on pages opened
  afresh (**c:badge-still-there**). Two polls later the check passes, and both move to *Changes
  requested* with nothing pressed (**c:moved**).
- **d** A merge shows *Merged* on both (**d:merged**). Another pull request shows *Closed*
  (**d:closed**), then *Open* once it's reopened and its panel opened (**d:reopened**).
- **e** GitHub refuses a read. The panel keeps its facts (**e:kept**), and says why the read failed
  and how old they are (**e:says-why**).
- **f** A cancelled task that's tried again runs again (**f:ran-again**) and keeps its badge, at a
  phone's width (**f:badge**).

**Anti-game:** graded on the words the page draws, against what the scripted GitHub was set to, never
on the stored record. Nothing is pressed before **a:badge** and **c:moved** are read, and leg c's pages
are new, so a look can't stand in for what the app hears by itself. Leg c waits out two polls after the
cancels, so what the tasks' own follows were still owed can't pass for the item's.

**The one change to the host:** its poll runs each minute, not each five.

**Model:** n/a. The coder is scripted.

**Run:** `PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers pnpm tsx goals/workstation-lab/a-pull-request-outlives-its-tasks/run.mts`
(unset `FSDEV_*` first; about six minutes). It needs Workstation's packages built. `GOAL_LEGS=a,c`
runs some legs. The run keeps pictures of the sheet in its scratch folder's `shots`.

**Controls** (legs a to c):
- `GOAL_CONTROL=old-screen`: the pages are built from the source as it was before this badge, at
  `9dbca5542`, which the clone must hold. Must fail `c:badge-still-there`.
- `GOAL_CONTROL=runs-own-copy`: the badge says the state each task's own run last saw, as the *Pull
  Requests* tab does. Must fail `c:moved`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-31 | FIX-3484, before its PR | n/a | PASS | Legs a to f, six minutes. e: *This GitHub account can't see that pull request.* over the same facts |
| 2026-12-31 | same | n/a | control `old-screen`: held | `c:badge-still-there` red: a cancelled task has no badge |
| 2026-12-31 | same | n/a | control `runs-own-copy`: held | `c:moved` red: both stay at *Open* |
| 2026-12-31 | same, with FIX-3483's review fixes | n/a | FAIL | `c:badge-still-there`, the check's own fault: it read a new page's badge before its record had loaded. It waits for that now |
| 2026-12-31 | same, waiting | n/a | PASS | Legs a to f; `old-screen` held again |

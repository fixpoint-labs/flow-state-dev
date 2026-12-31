# work-items › a pull request closes only when GitHub says

**Issue:** FIX-3483
**Outcome:** A pull request that a task records has one work item. The item says what GitHub says, also after every task on it is cancelled, and only GitHub's merge or close ends it.
**Input:** `fixtures/input.json` (the workers, the user and one task's words). The checks' names, the pull requests' titles and branches, and the reviewers are drawn at random on every run, so any others must pass too.
**Signal:** Workstation's own host (`goals/lib/pull-requests`) over HTTP, with a scripted coder that runs `gh pr create` itself, against a scripted GitHub (`goals/lib/scripted-github.mts`) it hears by its own poll. Each item is read through the view a screen reads it by.
- **a:** the recorded pull request has an item (`a:made`) with GitHub's title, link and commit (`a:says-github`). One check passes, one runs and a reviewer approves: the item says so (`a:checks-and-reviews`).
- **b:** a second task runs in a session of its own (`b:two-sessions`). Both sessions recorded the same pull request (`b:both-recorded`, `b:one-pull-request`), and its item is the one that was there (`b:same-item`).
- **c:** both tasks are cancelled (`c:cancelled`) and the item stays open (`c:still-open`). Two polls later a check fails and another reviewer asks for changes. Both reach the item (`c:check-arrived`, `c:review-arrived`), and the app called no model for it (`c:no-model`).
- **d:** a merge ends one as *merged* (`d:merged`) and a close ends another as *closed* (`d:closed`), and neither is followed after it (`d:stops-following`). The closed one reopens, is open after one look (`d:open-after-one-look`), and its next check reaches it (`d:check-arrived`).
- **e:** one that GitHub merged before it was recorded (`e:merged-first`) is closed in every read (`e:closed-from-the-start`) and is never followed (`e:never-followed`).
**Anti-game:** Graded on the item as a screen reads it, on what each task's session recorded, and on the scripted GitHub's own record. No leg looks (`lookAtWorkItem`) but **d**, once, after the reopen: a look anywhere else would hide a follow that hears nothing. Leg c waits out two polls after the cancels, so what the tasks' own follows were still owed can't pass for the item's. The model's calls are floored with `over`, so a log that records nothing is CAN'T TELL.
**The one change to the host:** its poll runs each minute, not each five.
**Model:** n/a. The coder is scripted, and the model answers every call with the same word.
**Run:** `pnpm tsx goals/work-items/a-pull-request-closes-only-when-github-says/run.mts` (unset `FSDEV_*` first). About ten minutes. It needs Workstation's packages built.
**Controls:**
- `GOAL_CONTROL=follow-names-task` (legs a to c): the item's follow names the task that recorded the pull request, as the old workstream's did, so cancelling the task ends it. Must fail `c:check-arrived`.
- `GOAL_CONTROL=never-after-close` (leg d): the item's follow is refused once it has heard a close, as the task's own is. Must fail `d:check-arrived`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-31 | FIX-3483, before its PR | n/a | FAIL | `d:check-arrived`. The look that opened the reopened one had started its follow again, and the poll, which hadn't finished with the old close, ended it a minute later |
| 2026-12-31 | FIX-3483, before its PR, with that fixed | n/a | PASS | Legs a to e, eight minutes. In c, 6 model calls before the item was alone and none for it |
| 2026-12-31 | same | n/a | control `never-after-close`: held | `d:check-arrived` red |
| 2026-12-31 | same, before the fix | n/a | control `follow-names-task`: held | `c:check-arrived` red: the cancel left the follow hearing only the close |
| 2026-12-31 | FIX-3483 with its review fixes, on the shared host FIX-3484 moved out | n/a | PASS | Legs a to e |
| 2026-12-31 | same | n/a | control `never-after-close`: held | `d:check-arrived` red |

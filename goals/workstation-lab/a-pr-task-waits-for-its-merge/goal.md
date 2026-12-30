# workstation-lab › a PR task waits for its merge

**Issue:** FIX-2578 (epic FIX-2369), PR 2 (the apps); leg b reshaped by FIX-2781, leg a by FIX-2297

**Outcome:** In the Workstation lab, a coding task that names nowhere for its work opens a new pull
request when it finishes, with no review asked. It does not complete then. It stays open, waiting on that pull request. A steer from its popup's
box is one more run on the same attempt and coding session; that run's commit is pushed to the
same pull request with no review asked (a second pull request is never offered), so the task waits
on it again. Once
GitHub says the pull request merged, a steer is answered by one more run, and the task completes
with the pull request on its output.

**Input:** `fixtures/input.json`: the filing worker and the coder, one task's title and goal, and the
two steers. **Held-out**: no worker file, flow or page names any of it. The task is filed on the
filing conversation's board through its own `createTask`.

**Signal:** `fsdev dev --app @flow-state-dev/workstation/app` on a fresh store, every coding run on
harness-manager's scripted coder (`GOAL_HARNESS=stub`), no model credential, and
`goals/lib/github-stub`: the working folder's `origin` is
`git@github.com:acme/app.git`, a stub `ssh` first on the server's `PATH` takes the landing's push
to a local bare repository, and a stub `gh` answers `pr list`, `pr create`, the branch listing and
`repos/acme/app/pulls/N` from a state file. Setup files the task and waits for its run to land.

- **a:pushed** pull request 7 exists in the stub, opened from a branch the bare repository holds.
  **a:no-review** the run session holds no review stop. **a:open** once the run finished the row is `waiting` with an open `external` hold
  whose releaser names `…/7`.
- **b:no-review** a steer through the Inbox client's board `steer` (what the popup's Steer box
  calls) does not bring the row back to a review; **b:waits-again** it is `waiting` on a new
  external hold on `…/7`; **b:one-run** exactly one harness run (the scripted coder's first step,
  counted in the run session's items); **b:same-attempt**, **b:same-session**; **b:on-pr** PR 7's branch on the bare repository is at the run's branch tip; **b:one-pr** the
  stub still holds one pull request.
- **c:completed** stub set to merged, a steer: `done`, its output's `pullRequests` names PR 7
  merged at the stub's link; **c:one-answer** exactly one harness run, the one that answers the steer (FIX-2884).

**Anti-game:** graded on the board's rows (`listTasks`, `getTask`), the run session's items, the
stub's state and call logs, and the bare repository's branches; never on what the manager returned.
Runs are counted from what the scripted coder narrates in the session. The steers go through the
board, as the page sends them, so a board steer that left the wait open fails b:waits-again.

**Model:** n/a. The server gets no model credential.

**Run:** `pnpm tsx goals/workstation-lab/a-pr-task-waits-for-its-merge/run.mts`

**Controls:** `GOAL_CONTROL=no-wait`: the coder flow built with `awaitPullRequests: false` (a
scratch patch applied as the server loads, `goals/lib/module-patch`). Must FAIL a:open (opening the pull
request completes the task); b and c are then not reached (`b:reached`, `c:reached` go red with it).

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-07 | on 870b759f, this change pre-commit | n/a | PASS | a: Open a PR pushed the run's branch and opened #7; in_progress on attempt 1, one external hold. b: 1 run, attempt 1, same run session, back to review; Open a PR again: waiting on #7, still 1 PR. c: completed, output PR 7 merged, no run. 9 gh calls, 5 ssh calls |
| 2026-11-07 | same | n/a | FAIL (expected, `no-wait`) | a:open: after Open a PR the row reads completed, no external hold; b and c not reached |
| 2026-11-17 | on c0bf4f40, FIX-2781 pre-commit | n/a | PASS | a: Open a PR opened #7, waiting. b: 1 run, attempt 1, same session, no review; PR 7's branch on the remote at the run's tip, waiting on #7, 1 PR. c: completed, PR 7 merged, no run. 12 gh calls, 5 ssh calls |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | n/a | PASS | a: #7 opened from a pushed branch, waiting on attempt 1. b: 1 run on the same attempt and session, no review, waiting on #7 again, 1 PR. c: one run answered the steer, `done` with PR 7 merged. Red before: the stub `ssh` and `gh` read their settings from an environment the workspace now filters (FIX-2687); b stopped reading at `running`; c still said a steer after the merge runs nothing, which FIX-2884 changed |
| 2026-12-29 | b9c4e03d30 + this change | n/a | PASS | a: the run pushed its branch and opened #7 with no review, waiting on attempt 1. b: 1 run on the same attempt and session, no review, waiting on #7 again, 1 PR. c: one run answered the steer, `done` with PR 7 merged. 15 gh calls, 18 ssh calls |
| 2026-12-29 | same | n/a | FAIL (expected, `no-wait`) | a:open: the row reads done, no external hold; b and c not reached |

# shift-manager › a PR task waits for its merge

**Issue:** FIX-2578 (epic FIX-2369), PR 2 (the apps); leg b reshaped by FIX-2781

**Outcome:** In Shift Manager's DevTeam Lab, a coding task you accept with **Open a PR** does not
complete when the pull request opens. It stays open, waiting on that pull request. A line in the
task's session (what its composer sends) is one more run on the same attempt and coding session;
that run's commit is pushed to the same pull request with no review asked (the pull request is
where it is reviewed, and a second one is never offered), so the task waits on it again. Once GitHub says the pull request merged, a line is
answered by one more run, and the task completes with the pull request on its output.

**Input:** `fixtures/input.json`: the task's goal and the two lines. **Held-out**: no worker file,
flow or page names any of it. The Shift Coordinator files the task for `eng.coder` on Storefront
(its scripted model's one tool call).

**Signal:** in process, the DevTeam Lab (`openLab`) with `reviewChanges`, on SQLite, served over
HTTP so Shift Manager's own reads (its views and collections) and send (`sendTurn`) reach it. The coder
runs on harness-manager's scripted harness. Storefront names
`git@github.com:acme/app.git`, which the workspace maps to a local checkout (`checkouts`) whose
`origin` is that remote. `goals/lib/github-stub` is first on `PATH`: a stub `ssh` takes the
landing's push to a local bare repository, a stub `gh` answers `pr list`, `pr create`, the branch
listing and `repos/acme/app/pulls/N` from a state file.

- **a:pushed** pull request 7 exists in the stub, opened from a branch the bare repository holds.
  **a:open** after Accept with Open a PR (`{ verdict: "accepted", land: "pull-request" }` on the
  task's Inbox item, as the card answers it) the row is `waiting` with an open `external` hold
  whose releaser names `…/7`.
- **b:no-review** a line through `sendTurn` to the run session's door does not bring the row back
  to a review; **b:waits-again** it is `waiting` on a new external hold on `…/7`;
  **b:one-run** exactly one harness run (the scripted harness's own log); **b:same-attempt**,
  **b:same-session**; **b:on-pr** PR 7's branch on the bare repository is at the run's branch tip; **b:one-pr** the stub still holds one pull request.
- **c:completed** stub set to merged, a line: `done`, its output's `pullRequests` names PR 7
  merged at the stub's link; **c:one-answer** exactly one harness run, the one that answers the line (FIX-2884).

**Anti-game:** graded on the board's rows (`getTask`), the harness's run log, the stub's state and
call logs, and the bare repository's branches; never on what the manager or the door returned.

**Model:** n/a. Scripted models; no credential is read.

**Run:** `pnpm tsx --tsconfig goals/tsconfig.json goals/shift-manager/a-pr-task-waits-for-its-merge/run.mts` (the `--tsconfig` resolves the app's `@/` imports)

**Controls:** `GOAL_CONTROL=no-wait`: the coder's managers built with `awaitPullRequests: false`
(a scratch patch, applied in a child that loads it). Must FAIL a:open (the accept completes the
task); b and c are then not reached (`b:reached`, `c:reached`). The run prints `CONTROL HELD` and exits 0 when it did.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-11-07 | on 870b759f, this change pre-commit | n/a | PASS | a: Open a PR pushed the run's branch and opened #7; in_progress on attempt 1, one external hold. b: 1 run, attempt 1, same run session, back to review; Open a PR again: waiting on #7, still 1 PR. c: completed, output PR 7 merged, no run. 9 gh calls, 5 ssh calls |
| 2026-11-07 | same | n/a | FAIL (expected, `no-wait`) | a:open: after Open a PR the row reads completed, no external hold; b and c not reached |
| 2026-11-17 | on c0bf4f40, FIX-2781 pre-commit | n/a | PASS | a: Open a PR opened #7, waiting. b: 1 run, attempt 1, same session, no review; PR 7's branch on the remote at the run's tip, waiting on #7, 1 PR. c: completed, PR 7 merged, no run. 12 gh calls, 5 ssh calls |
| 2026-11-17 | c0bf4f40 without the manager change | n/a | FAIL (expected, the bug) | b:no-review: after the line the run's commit came back for "Review the run's changes", though it is on open PR 7 |
| 2026-12-23 | 1c5ea52281 (PR 6817) + this change | n/a | PASS | a: #7 opened, waiting on attempt 1. b: 1 run, attempt 1, same session, no review, waiting on #7, 1 PR. c: one run answered the line, `done`, PR 7 merged. 15 gh calls, 9 ssh calls. Red before: the stub `ssh` and `gh` read their settings from an environment the workspace now filters (FIX-2687); b stopped reading at `running`; c still said a line after the merge runs nothing, which FIX-2884 changed |
| 2026-12-23 | same, `GOAL_CONTROL=no-wait` | n/a | FAIL (expected) | a:open: the row reads done, no external hold; b and c not reached |

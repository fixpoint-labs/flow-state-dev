# workstream-kit › closure: a coding task's pull request to a checked done

**Issue:** FIX-3316 (closure of epic FIX-3307)
**Outcome:** A pull request a coding task opens on its own is reviewed, its fix re-reviewed and its CI watched to a done checked at the merge, and a second person in the organization reads every step and can't change it.
**Input:** `GOAL_PR_REPO`, a scratch GitHub repository set up as below, and `fixtures/input.json` (the workers, the two users, the required check's name, the words of the review thread and of the user's note). Held-out: a different scratch repository, thread and note must pass too; task tokens and branches are new on every run.
**Signal:** packed Teammates, npm-installed outside this workspace, opened by `host.mts` with a scripted harness and a scripted reviewer (Teammates' `pullRequestReview`). It hears GitHub by its own poll, as it ships.
- **a:** the harness's own `gh pr create` opens one workstream, in the session that recorded it (`a:recording-session`); GitHub holds one review by that workstream on each of three heads (`a:reviewed-every-head`); the required check goes red on the second and green on the third, and `checksGreen` never passes on the red one (`a:ci-went-red-then-green`, `a:green-after-red`); it then waits (`a:waits-for-the-merge`), refuses an early finish (`a:finish-refused`), and is first read done only after the merge GitHub records (`a:done-only-after-merge`); the task completes (`a:task-done`), with no accept asked of alice (`a:no-accept-asked`). bob reads it (`a:member-reads`, `a:member-reads-each-milestone`), and his write is refused by the route and from inside a flow (`a:member-write-refused`). On the task's steers: the review thread and the red check each reached it once, from GitHub (`a:heard-github-once`), and the workstream sent none (`a:workstream-steers-nothing`). A second session of alice's that records the same pull request gets a workstream of its own (`a:second-session-own`) and is steered by neither (`a:second-session-steers-none`), while the first still reviews every head.
- **b:** the task's second pull request has its own workstream (`b:one-each`), reviewed and done (`b:second-reviewed-once`, `b:second-done`). Each run of the task follows both again, and that runs no round (`b:*-opened-once`): the workstream answers *already open*.
- **c:** a reviewer that always leaves a thread: after three reviews alice is asked (`c:asked-at-the-cap`), and the task is told once (`c:cap-told-once`); bob can't answer (`c:member-answer-refused`); *one more round* reaches the task once (`c:answer-told-once`) and reviews one more head (`c:one-more-round`); *stop* ends it not done (`c:stop-ends-not-done`) with her note told once (`c:note-told-once`), under the task's 20 steers (`c:under-the-steer-limit`).

**Anti-game:** the reviews, checks, heads and merge time are GitHub's own answers; the steers are the task's; the opening turns are the session's own requests; progress is what bob reads through the resource route, polled from the first second to the last. No assertion reads a child block's return or the host's log, and the check opens no workstream. An empty read is CAN'T TELL. The harness looks at GitHub when it is woken, as an agent does, so a fix is no evidence that the words reached the task: `a:heard-github-once` is.
**No accept:** every run's commits are on its open pull request, so the task never stops for its owner's accept while its pull requests are open (`a:no-accept-asked`, FIX-3360). Nobody accepts anything in this check: a run that asked would leave its task deaf to GitHub. A merge that lands while a run is finishing does ask once, until a later poll closes it; the evidence counts those.
**Model:** n/a. The harness and reviewer are scripted.
**Run:** `GOAL_PR_REPO=owner/name GITHUB_TOKEN=<operator> GOAL_AGENT_GITHUB_TOKEN=<agents' account> pnpm tsx goals/workstream-kit/closure-a-coding-tasks-pull-request-to-a-checked-done/run.mts`, on Node 24 (unset `FSDEV_*` first). A run without what it needs is `blocked:`, FAIL. The poll runs every five minutes, so allow an hour or more. `GOAL_PROJECT=<folder>` reuses an installed release; `GOAL_PREBUILT=1` packs what is already built.
**Rehearsal:** `GOAL_REHEARSAL=1` runs the same check against `scripted-github.mts`, polled every minute, in about ten minutes with no account. It shows the check can pass and fail. It is never the closure's verdict.
**Controls:** leg a only.
- `GOAL_CONTROL=no-workstream` opens the host with no reviewer, which is how `main` was before the epic: must fail `a:reviewed-every-head` and `a:member-reads`.
- `GOAL_CONTROL=finish-writes-done` patches the installed kit's `finish` to write done itself: must fail `a:done-only-after-merge`; also red `a:finish-refused`.
- `GOAL_CONTROL=never-merged` never merges: must fail `a:done-only-after-merge`; also red `a:task-done`.

## The scratch repository
- Public, its default branch `main` holding the files of `scratch-repository/`, Actions enabled.
- Classic branch protection on `main` that requires the check `goal-ci`, with no required review and no "up to date" rule. A ruleset alone isn't read.
- Two accounts. The operator is an admin: it reviews and merges, and its token reads the protection, checks and Actions. The agents' account can write: it opens the pull requests. One account can't do both, since a task never hears its own account's reviews.
- Merge commits allowed.
- A machine with both real tokens, `gh`, Node 24, and GitHub and npm reachable. Behind a proxy, `NODE_USE_ENV_PROXY=1`.

The run closes the pull requests it opened and leaves their branches and `goal-work/` files.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-22 | d53fda2db2 | n/a | none yet | No `GOAL_PR_REPO` run: no scratch repository exists. The rows below are rehearsals and don't count. |
| 2026-12-22 | d53fda2db2 | n/a | REHEARSAL, FAIL | Every assertion of legs a, b and c held but two. `a:heard-github-once`: the review thread reached the task 0 times; the review and its comment came in one poll, the review answered the task's wait, and the comment was marked delivered with its turn failed (`task-running`). `b:*-refollow-no-turn`: three `open` turns a workstream, two of them "already open". |
| 2026-12-22 | d53fda2db2 | n/a | REHEARSAL, controls | `no-workstream`, `finish-writes-done` and `never-merged` each CONTROL HELD. An earlier `never-merged` run was broken by the product: woken by the red check, the task stayed `queued` with its turn owed until the run gave up 18 minutes later. |
| 2026-12-22 | c291f34e66 | n/a | REHEARSAL, PASS | Legs a, b and c, with nobody accepting. Merged at 19:50:12, done at 19:51:09; the review and the red check reached the task once each. The run before it, on the same product code, asked for an accept twice when the merge landed while a run was finishing (FIX-3362). |

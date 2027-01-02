# work-items › a pull request is reviewed to its merge

**Issue:** FIX-3538
**Outcome:** A pull request that a coding task opens is reviewed, mended and reviewed again with nobody asking, and ends only when GitHub says it's merged. Somebody else's costs nothing, and what waits on it starts when it merges.
**Input:** `fixtures/input.json`: three small files with a fault planted in each, and one with none. Which two are used is drawn on every run, and so are the checks' names and a word in each title. A new file and fault of the same shape must pass too.
**Signal:** Workstation's own host (`goals/lib/pull-requests`) over HTTP, with `plugins/pull-request-reviewer` packed, added to a folder and loaded from its bundle, on a real model. The coder is scripted: it commits the file as it is given, and told of a review, mends the fault only when the review names its line. GitHub is scripted (`goals/lib/scripted-github.mts`), and heard by the host's own poll.
- **a:** the file is wrong (`a:starts-wrong`), and then right (`a:the-fault-is-mended`), which is told by running it. The review before the fix names the line (`a:the-review-names-it`) and the fix is reviewed too (`a:the-fix-is-reviewed`). Then the item goes on to its checks (`a:moves-on-when-it's-good`). Each commit has one review at most, always a comment from the agents' account (`a:one-review-a-commit`, `a:only-comments`). With its checks passed it's still open (`a:not-merged-until-github-says`), and the merge ends it and the task (`a:done-at-the-merge`, `a:task-done`).
- **b:** somebody else's pull request gets an item that's for nobody (`b:theirs-has-an-item`). Ours, a draft, waits on it (`b:linked`) and is marked ready. Then others open until the hour's events of that repository are used up (`b:hour-used-up`). Ours isn't reviewed meanwhile (`b:starts-nothing`), and neither is theirs (`b:theirs-costs-nothing`). Theirs merges, and ours is reviewed (`b:heard-the-merge`).
- **c:** the coding task is cancelled before its review. The user is asked what to do with the finding, once, with no second review (`c:asks-what-to-do`, `c:one-review-then-waits`), and then who should do it (`c:asks-who`). The new task mends it on the same pull request (`c:a-new-task-mends-it`), and that's reviewed (`c:its-fix-is-reviewed`).
**Anti-game:** The reviews, commits and merges are read from GitHub and never from our own record of them. The coder isn't told that there's a fault, and a review that misses it leaves it there. A finding anywhere else gets an empty commit, so a reviewer that invents them uses up its rounds.
**Not measured here:** real GitHub. The spec asks for a run on two scratch repositories there, and that one is still to do.
**The two changes to the host:** its poll runs each minute, not each five. And a user hears 2 events of a whole repository in an hour, not 30, since each poll passes on only the latest and 30 would take half an hour.
**Model:** `openai/gpt-6-luna` for the reviewer, which is what Workstation starts on. Every other call gets the same word.
**Run:** `pnpm tsx goals/work-items/a-pull-request-is-reviewed-to-merge/run.mts` (unset `FSDEV_*` first; needs `AI_GATEWAY_API_KEY` and Workstation's packages built). About fifteen minutes.
**Controls:**
- `GOAL_CONTROL=reviewer-off` (leg a): the plugin isn't added. Must fail `a:the-fault-is-mended`.
- `GOAL_CONTROL=merged-on-our-word` (leg a): an item takes its checks passing for the merge. Must fail `a:not-merged-until-github-says`.
- `GOAL_CONTROL=no-thread-follow` (leg b): a pull request that's waited on is heard only with the rest of its repository. Must fail `b:heard-the-merge`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2027-01-01 | FIX-3538 branch | openai/gpt-6-luna | PASS | Legs a, c and b, each on its own run, on a scripted GitHub. Not yet run on real repositories. |
| 2027-01-01 | FIX-3538 branch | openai/gpt-6-luna | CONTROLS HELD | `reviewer-off`, `merged-on-our-word` and `no-thread-follow` each failed the check they name. |
| 2027-01-02 | FIX-3538 branch | openai/gpt-6-luna | PASS | Legs a and c again, once findings went straight to the coding task. Leg b and the controls weren't run again. |

---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/core": patch
"@flow-state-dev/github": patch
---

A coding run stopped for silence now says what it was on, in the task's error and in the next attempt's "Why the last attempt stopped": its last step and the last thing it said, each when it has one, as in `No output from Claude Code for 20 mins; stopped. Its last step: Running gh pr checks 7229. It last said: Polling CI in the background…`. A session turn stopped for silence ends the same way (FIX-3569).

A coding run whose pull request's failed checks reach its task is told not to wait on CI: end its turn with GitHub's checks reported as pending. A follower says so with the new `PullRequestFollower.wakesOnFailedCheck`, which `githubTrustedReviewers().follow` sets, since its screen passes every failed check. A plain `followPullRequest` doesn't set it: its sender screen drops a check from a bot the service doesn't trust, such as `github-actions`, so its runs are promised nothing. `PromptRunContext.wakesOnFailedCheck` carries it to a mode's own instructions.

Docs: the harness runs reference, where it gives the silence stop's words; the kits and harness runs references on `onPullRequestRecorded`, for which follower turns the line on.

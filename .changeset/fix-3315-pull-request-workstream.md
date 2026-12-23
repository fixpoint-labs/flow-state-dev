---
"@flow-state-dev/workforce": minor
"@flow-state-dev/workstreams": minor
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": minor
---

Every pull request a coding task opens can be reviewed to its merge by one workstream (FIX-3315).

- **`pullRequestWorkstream({ review, github })`** (workforce) is a workstream of three milestones: `reviewed` (your `review` block judges the current head, and the workstream posts what it says), `checksGreen` (the head's required checks, as a whole, each a check run or a commit status) and `merged`. A push goes back to `reviewed`, three rounds at most; then the user picks one more round or stop, with a note. A close unmerged ends it. Its judges read GitHub as the user; an event only says when to look again.
- **A reviewer only judges.** `review` is one block, `PullRequestReviewer`: it is given the title, the description, the changed files with their diffs and the files left out (`pullRequestDiffSchema`), and returns a `PullRequestReview`, a summary and findings by file and line (`pullRequestReviewSchema`). The workstream reads the diff, cut by whole files, and posts one review per head for each user, however many of their sessions follow the pull request, always a `COMMENT`, with every finding in its body and no line comments. When the head moved while it was judged, nothing is posted. When the reviewer fails or GitHub can't be reached, the user is asked at once, with the reason, and the head doesn't count as reviewed.
- **A coding task hears the reviews the workstream posts**, with one GitHub account and no trusted-reviewers list (FIX-3353). A posted review is recognised by its exact text and the account that posted it, once: an edited review, a copy, an ordinary comment from the same account and another user's review are still dropped. A review with no findings wakes nobody. Adding a reviewer therefore trusts it to steer your coding tasks. A custom subscription screen is told in its new fourth argument, `marks.appReview`.
- **`followPullRequest({ workstream })`** opens it, by key, in the session that recorded the pull request, for a run that works a task, with its own follow of reviews, checks, pushes and the close from any sender. The task's own follow is unchanged. The workstream steers the task only at the cap and with the user's answer. A failed or cancelled task's workstream ends not done.
- **`workstreamMessages(installation)`** is the workstreams kit's `onMessageReceived` for a Workforce app; `githubTrustedReviewers().follow(github, { workstream })` passes it through.
- **`pullRequestWorkstreamKit({ review, reviewer, github, installation })`** (`reviewer` is what a review's first line calls it) is the workstream with the workstreams kit that serves it, for a host: install `kit` after the workforce kit and pass `workstream` to the follow.
- **GitHub events:** a pushed pull request is a `push` event, from the webhook's `synchronize` and from the poll (once per head).
- **Workstreams:** a verdict may move to `"end"` (ended, not done); a milestone's `answers` lists what the user may answer; `onQuestion` and `onAnswer` are told each question and answer; `end` while the user is asked takes the question out of the Inbox. A judge is given `did`, the line its milestone's act returned this round, or null.
- **Teammates:** a plugin that fills the `teammates.pullRequestReviewer` slot with a reviewer turns the workstream on; two are refused by name at start. The first-party one is `plugins/pull-request-reviewer`: `teammates pack plugins/pull-request-reviewer`, then `teammates add pull-request-reviewer-1.0.0.fsd-plugin`. It runs on the install's default model.
- **Teammates:** a block that names an intent the app doesn't declare, such as a plugin's, now runs on the model in the settings under `teammates start`. It failed before with "No model is configured".
- **App host:** `slotFills(kits, key, fill)` (`@flow-state-dev/app/host`) is what fills one slot in code, for a host that reads it before it builds the app.

Docs: apps/docs/docs/build/workstreams.md (a section, "Reviewing every pull request"); apps/docs/docs/catalog/starters/teammates.md (a section, "Adding a pull request reviewer"); packages/workforce/README.md (the Pull Request workstream's exports)

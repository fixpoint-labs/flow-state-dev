---
"@flow-state-dev/workforce": minor
"@flow-state-dev/workstreams": minor
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": minor
---

A plugin can review every pull request a coding task opens, and the task fixes what the review finds (FIX-3353).

- **Breaking: a reviewer only judges.** `pullRequestWorkstream({ review })` and `pullRequestWorkstreamKit({ review })` (workforce) took an act that posted its own GitHub review. `review` is now one block, `PullRequestReviewer`: it is given the title, the description, the changed files with their diffs and the files left out (`pullRequestDiffSchema`), and returns a `PullRequestReview`, a summary and findings by file and line (`pullRequestReviewSchema`). Move your judgment into that block and drop the code that posts. `reviewer` names it on a review's first line.
- **The workstream posts the review.** It reads the diff, cut by whole files, and posts one review per head for each user, however many of their sessions follow the pull request, always a `COMMENT`, with every finding in its body and no line comments. When the head moved while it was judged, nothing is posted. When the reviewer fails or GitHub can't be reached, the user is asked at once, with the reason, and the head doesn't count as reviewed. `reviewed` now counts only these reviews: any submitted review on the head passed it before.
- **A coding task hears the reviews the workstream posts**, with one GitHub account and no trusted-reviewers list. A posted review is recognised by its exact text and the account that posted it, once: an edited review, a copy, an ordinary comment from the same account and another user's review are still dropped. A review with no findings wakes nobody. Adding a reviewer therefore trusts it to steer your coding tasks. A custom subscription screen is told in its new fourth argument, `marks.appReview`.
- **Teammates:** a plugin that fills the `teammates.pullRequestReviewer` slot with a reviewer turns the workstream on; two are refused by name at start. The first-party one is `plugins/pull-request-reviewer`: `teammates pack plugins/pull-request-reviewer`, then `teammates add pull-request-reviewer-1.0.0.fsd-plugin`. It runs on the install's default model. The slot replaces the host's `pullRequestReview` option, which is removed.
- **Teammates:** a block that names an intent the app doesn't declare, such as a plugin's, now runs on the model in the settings under `teammates start`. It failed before with "No model is configured".
- **Workstreams:** a judge is given `did`, the line its milestone's act returned this round, or null.
- **App host:** `slotFills(kits, key, fill)` (`@flow-state-dev/app/host`) is what fills one slot in code, for a host that reads it before it builds the app.

Docs: apps/docs/docs/build/workstreams.md (rewrite "Reviewing every pull request": `review` judges and posts nothing, and in Teammates a plugin's slot fill turns it on, not `pullRequestReview`); apps/docs/docs/catalog/starters/teammates.md (a section, "Adding a pull request reviewer"); packages/workforce/README.md (the Pull Request workstream's exports)

---
"@flow-state-dev/workforce": minor
"@flow-state-dev/workstreams": minor
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": minor
---

A plugin can review every pull request a coding task opens, and the task fixes what the review finds (FIX-3353).

- **Breaking: a reviewer only judges.** `pullRequestWorkstream({ review })` and `pullRequestWorkstreamKit({ review })` (workforce) took an act that posted its own GitHub review. They now take `reviewers`, one or more of `{ name, judge }` (`NamedPullRequestReviewer`). A `judge` is one block, `PullRequestReviewer`: it is given the title, the description, the changed files with their diffs and the files left out (`pullRequestDiffSchema`), and returns a `PullRequestReview`, a summary and findings by priority (`P0` to `P3`), file and line (`pullRequestReviewSchema`). Move your judgment into that block and drop the code that posts: `pullRequestWorkstream({ reviewers: [{ name: "my reviewer", judge }], github })`.
- **The workstream posts the review.** It reads the diff, cut by whole files, and posts one review per head for each user, however many of their sessions follow the pull request, always a `COMMENT`, with its findings in its body, the most urgent first, and no line comments. When the head moved while it was judged, nothing is posted. Several reviewers get the same diff side by side and share that one review, which says who found what. When one of them fails or GitHub can't be reached, the user is asked at once, with the reason and which reviewer failed, nothing is posted, and the head doesn't count as reviewed. `reviewed` now counts only these reviews: any submitted review on the head passed it before.
- **A coding task hears the reviews the workstream posts**, with one GitHub account and no trusted-reviewers list. A posted review is recognised by its exact text and the account that posted it, once: an edited review, a copy, an ordinary comment from the same account and another user's review are still dropped. A review with no findings wakes nobody. Adding a reviewer therefore trusts it to steer your coding tasks. A custom subscription screen is told in its new fourth argument, `marks.appReview`.
- **Teammates:** a plugin that fills the `teammates.pullRequestReviewer` slot with a reviewer turns the workstream on, and several plugins may each add one. The first-party one is `plugins/pull-request-reviewer`: `teammates pack plugins/pull-request-reviewer`, then `teammates add pull-request-reviewer-1.0.0.fsd-plugin`. It runs on the install's default model.
- **Breaking, Teammates: `openTeammates({ pullRequestReview })` is removed.** The slot replaces it, and takes a block that judges, not an act that posts:

  ```ts
  // Before: an act that posted its own review
  openTeammates({ ...options, pullRequestReview: reviewAndPost });

  // After: a kit that fills the slot with a block returning { summary, findings }
  const reviewer = defineKit({
    name: "my-reviewer",
    requires: [teammates],
    contributes: () => ({ [teammates.slots.pullRequestReviewer]: [judge] }),
    install: () => ({ flows: [] }),
  });
  openTeammates({ ...options, kits: [reviewer()] });
  ```

- **Workstreams:** a judge is given `did`, the line its milestone's act returned this round, or null.
- **App host:** `slotFills(kits, key, fill)` (`@flow-state-dev/app/host`) is what fills one slot in code, for a host that reads it before it builds the app.

Docs: apps/docs/docs/build/workstreams.md (rewrite "Reviewing every pull request", which describes the old contract: its example passes `review: ActBlock`, it says the act "must post one GitHub review", and it turns Teammates on with `pullRequestReview`); apps/docs/docs/build/webhooks/github-reviews.md (step 4 and the trusted-reviewers intro: the workstream's own reviews are heard without the list, even from the account the agents use); apps/docs/docs/catalog/starters/teammates.md (a section, "Adding a pull request reviewer"; and "A GitHub account for the agents" says a run ignores every comment from its own account); apps/docs/docs/reference/workforce.md (`operatorGitHub`'s `agentToken` row and "Events a pull-request follow hears" for the same exception; `marks.appReview`; the Pull Request workstream's exports); packages/workforce/README.md (those exports)

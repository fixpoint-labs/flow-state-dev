# @flow-state-dev/github

## 0.1.0

### Minor Changes

- 5e7f3bf: Workstation puts merge conflicts first, and fixes them (FIX-3523). A task's pull request badge says _Merge conflicts_ ahead of failing checks and requested changes, and its panel says so too.

  When GitHub says a pull request conflicts with its base branch, the task that opened it is woken to merge that branch in, resolve the conflicts and push, as it already is for a failed check. It hears of a conflict once for each commit. A pull request whose task was cancelled or failed shows its conflicts and is left alone, and so does one from a fork.

  `@flow-state-dev/github` reports a conflict as a `check` event from GitHub named `merge conflicts`, to anyone who follows the pull request's checks. Only polling finds one: GitHub sends no webhook for it. A pull request's facts have `conflicts`.

  Docs: the Workstation page (the pull request badge, and what wakes a coding task), the GitHub page (the `check` events a poll reports)

- 7bc003b: Every GitHub pull request a coding task records gets one work item, shared by every task on it (FIX-3483). It says the pull request's title, state, latest commit and checks, and what each reviewer last said. It keeps up with GitHub after every task on it is cancelled, and closes only when GitHub says merged or closed. One that is closed and then reopened opens again at its next look.

  The `github` kit now needs the `workItems()` kit from `@flow-state-dev/work-items`, and an app without it refuses to start and says so: add `workItems()` to `kits`, beside `workforce(…)` and `github(…)`. A provider you write yourself for `github({ provider })` also needs `call`, which reads GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` give it. `followPullRequest` opens the item after it follows the pull request for the task; when that fails, the run says so in a note and carries on.

  A page reads one with `useView(workItemView<PullRequestFacts>(), { type: "pull-request", key })`; the `PullRequestFacts` and `PullRequestReviewer` types come from the new `@flow-state-dev/github/browser`. _Approved_ means that a reviewer said so, not that GitHub would let it be merged. A pull request recorded before this upgrade gets its item when a run records or follows it again.

  Docs: `reference/harness-runs.md` (_Following a run's pull requests_: the item, and what it says), `reference/github.md` (the kit needs `workItems()`, and `call` on a provider), `reference/kits.md` (what `github` requires), `packages/github/README.md` (`workItems()` in the setup, `PullRequestFacts`), `packages/workstation/README.md` ("The host": the `workItems()` kit)

- 8fecf1a: GitHub is a package of its own, `@flow-state-dev/github`. An app that uses GitHub installs it and lists `github({ provider, … })` beside `workforce(…)` and `workItems()`; an app that doesn't gets no GitHub code. What an app has stored, its webhook address and its environment variables stay as they were. FIX-3482

  `workforce({ github })` is refused, and the message names the package. To upgrade, move that object to `github(…)` in `kits`, add `workItems()` from `@flow-state-dev/work-items` beside it, and import these from `@flow-state-dev/github` instead of `@flow-state-dev/workforce`, under the same names: `normalizeGitHubEvent`, `GitHubEventInput`, `GitHubNormalizeOptions`, `githubSubscriptionProvider`, `GitHubSubscriptionProvider`, `GitHubSubscriptionProviderOptions`, `checkGitHubToken`, `operatorGitHub`, `operatorGitHubToken`, `readOperatorGitHubToken`, `GhRunner`, `OperatorGitHub`, `OperatorGitHubOptions`, `OperatorGitHubTokenRead`, `ReviewReplies`, `ReviewReplyDraft`, `ReviewReplyOutcome`, `ReviewReplyPullRequest`, `ReviewReplyTask`, `githubServiceFlow`, `GitHubServiceFlowOptions`, `followPullRequest`, `FollowPullRequestOptions`, `githubTrustedReviewers`, `githubTrustedReviewersScreen`, `GitHubTrustedReviewers`, `GitHubTrustedReviewersOptions`, `GitHubTrustedReviewersScreenOptions`, `GITHUB_REVIEWERS_DOC`, `githubLoginsListed`, `githubReviewersDocument`. `GitHubConfig` is new: what `github(…)` takes. The types a provider for any other service is written with stay in `@flow-state-dev/workforce`: `SubscriptionProvider`, `SubscriptionPollCursor`, `SubscriptionPollResult`, `SubscriptionScreens` and `CustomScreen`.

  The Pull Request workstream is gone, with `pullRequestWorkstream`, `pullRequestWorkstreamKit`, `workstreamMessages`, `PullRequestWorkstreamOptions`, `followPullRequest`'s `workstream` option and Workstation's `pullRequestReview` option. Both options are refused by name. A coding task still hears the reviews, comments and checks on the pull request it opened.

  Docs: new page `reference/github.md` (the GitHub part of `reference/workforce.md` moves to it); `reference/workforce.md`, `reference/webhooks.md`, `reference/kits.md`, `reference/harness-runs.md`, `reference/environment.md`, `reference/glossary.md`, `catalog/index.md`, `catalog/workforce/routines.md`, `build/webhooks/github-reviews.md` and `build/workstreams.md` (the page goes, with its sidebar entry, its links, the glossary's Workstreams table and `STILL_LINKED` in `apps/docs/scripts/api-reference/packages.mjs`; its Workgroups part moves to `catalog/workforce/messaging.md`) under `apps/docs/docs`; `packages/github/README.md`, `packages/workforce/README.md`, `packages/workstation/README.md`, `packages/workstreams/README.md` (the kit isn't published).

### Patch Changes

- 42dfbfa: A coding run stopped for silence now says what it was on, in the task's error and in the next attempt's "Why the last attempt stopped": its last step and the last thing it said, each when it has one, as in `No output from Claude Code for 20 mins; stopped. Its last step: Running gh pr checks 7229. It last said: Polling CI in the background…`. A session turn stopped for silence ends the same way (FIX-3569).

  A coding run whose pull request's failed checks reach its task is told not to wait on CI: end its turn with GitHub's checks reported as pending. A follower says so with the new `PullRequestFollower.wakesOnFailedCheck`, which `githubTrustedReviewers().follow` sets, since its screen passes every failed check. A plain `followPullRequest` doesn't set it: its sender screen drops a check from a bot the service doesn't trust, such as `github-actions`, so its runs are promised nothing. `PromptRunContext.wakesOnFailedCheck` carries it to a mode's own instructions.

  Docs: the harness runs reference, where it gives the silence stop's words; the kits and harness runs references on `onPullRequestRecorded`, for which follower turns the line on.

- d526240: `githubRequest` is exported (FIX-3549): one request to GitHub's API on a token, with GitHub's headers, a 20-second bound that covers the body, and the token redacted from any error. The provider's own reads now go through it, unchanged.
- 6d89606: FIX-3566: A pull request closed and reopened on the same commit no longer reads "Checks failing" from the GitHub Actions run GitHub cancelled and replaced. A failed run that a later run of the same workflow for the same pull request replaces doesn't count, so the checks read as running until the newer one ends. It needs a token that can read Actions; without one, the failure still counts.

  Docs: none.

- Updated dependencies [da6920a]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [70d36d9]
- Updated dependencies [aa6d125]
- Updated dependencies [7bc003b]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [8be937e]
- Updated dependencies [0521a20]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [7481281]
- Updated dependencies [195771b]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [8fecf1a]
- Updated dependencies [cf8632d]
- Updated dependencies [ede486d]
- Updated dependencies [d8a14f3]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [b9a53d7]
- Updated dependencies [6f6579d]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f609093]
- Updated dependencies [f18e0de]
- Updated dependencies [3ae1058]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
- Updated dependencies [18b47f7]
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workforce@0.7.0
  - @flow-state-dev/work-items@0.1.0

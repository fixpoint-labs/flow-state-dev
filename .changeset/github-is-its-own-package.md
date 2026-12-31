---
"@flow-state-dev/github": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/workstation": minor
---

GitHub is a package of its own, `@flow-state-dev/github`. An app that uses GitHub installs it and lists `github({ provider, … })` beside `workforce(…)`; an app that doesn't gets no GitHub code. What an app has stored, its webhook address and its environment variables stay as they were. FIX-3482

`workforce({ github })` is refused, and the message names the package. To upgrade, move that object to `github(…)` in `kits`, and import these from `@flow-state-dev/github` instead of `@flow-state-dev/workforce`, under the same names: `normalizeGitHubEvent`, `GitHubEventInput`, `GitHubNormalizeOptions`, `githubSubscriptionProvider`, `GitHubSubscriptionProvider`, `GitHubSubscriptionProviderOptions`, `checkGitHubToken`, `operatorGitHub`, `operatorGitHubToken`, `readOperatorGitHubToken`, `GhRunner`, `OperatorGitHub`, `OperatorGitHubOptions`, `OperatorGitHubTokenRead`, `ReviewReplies`, `ReviewReplyDraft`, `ReviewReplyOutcome`, `ReviewReplyPullRequest`, `ReviewReplyTask`, `githubServiceFlow`, `GitHubServiceFlowOptions`, `followPullRequest`, `FollowPullRequestOptions`, `githubTrustedReviewers`, `githubTrustedReviewersScreen`, `GitHubTrustedReviewers`, `GitHubTrustedReviewersOptions`, `GitHubTrustedReviewersScreenOptions`, `GITHUB_REVIEWERS_DOC`, `githubLoginsListed`, `githubReviewersDocument`. `GitHubConfig` is new: what `github(…)` takes. The types a provider for any other service is written with stay in `@flow-state-dev/workforce`: `SubscriptionProvider`, `SubscriptionPollCursor`, `SubscriptionPollResult`, `SubscriptionScreens` and `CustomScreen`.

The Pull Request workstream is gone, with `pullRequestWorkstream`, `pullRequestWorkstreamKit`, `workstreamMessages`, `PullRequestWorkstreamOptions`, `followPullRequest`'s `workstream` option (refused by name) and Workstation's `pullRequestReview` option. A coding task still hears the reviews, comments and checks on the pull request it opened.

Docs: `reference/workforce.md`, `reference/webhooks.md`, `reference/kits.md`, `reference/harness-runs.md`, `reference/environment.md`, `reference/glossary.md`, `catalog/index.md`, `catalog/workforce/routines.md`, `build/webhooks/github-reviews.md` and `build/workstreams.md` (its Pull Request workstream part goes) under `apps/docs/docs`; `packages/github/README.md`, `packages/workforce/README.md`, `packages/workstation/README.md`, `packages/workstreams/README.md` (the kit isn't published).

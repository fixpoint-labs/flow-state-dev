---
"@flow-state-dev/github": minor
"@flow-state-dev/work-items": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": minor
---

Every GitHub pull request a coding task records gets one work item, shared by every task on it (FIX-3483). It says the pull request's title, state, latest commit and checks, and what each reviewer last said. It keeps up with GitHub after every task on it is cancelled, and closes only when GitHub says merged or closed. One that is closed and then reopened opens again at its next look.

The `github` kit now needs the `workItems()` kit from `@flow-state-dev/work-items`, and an app without it refuses to start and says so: add `workItems()` to `kits`, beside `workforce(…)` and `github(…)`. A provider you write yourself for `github({ provider })` also needs `call`, which reads GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` give it. `followPullRequest` opens the item after it follows the pull request for the task; when that fails, the run says so in a note and carries on.

A page reads one with `useView(workItemView<PullRequestFacts>(), { type: "pull-request", key })`; the `PullRequestFacts` and `PullRequestReviewer` types come from the new `@flow-state-dev/github/browser`. *Approved* means that a reviewer said so, not that GitHub would let it be merged. A pull request recorded before this upgrade gets its item when a run records or follows it again.

Docs: `reference/harness-runs.md` (*Following a run's pull requests*: the item, and what it says), `reference/github.md` (the kit needs `workItems()`, and `call` on a provider), `reference/kits.md` (what `github` requires), `packages/github/README.md` (`workItems()` in the setup, `PullRequestFacts`), `packages/workstation/README.md` ("The host": the `workItems()` kit)

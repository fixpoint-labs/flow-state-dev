# @flow-state-dev/work-items

## 0.1.0

### Minor Changes

- 6f6579d: A new package, `@flow-state-dev/work-items`, keeps one shared record for each piece of work that lives somewhere else, such as a pull request: `defineWorkItemType` describes a kind of work, the `workItems()` kit goes beside `workforce()`, and `openWorkItem` makes or finds the record from any task (FIX-3481). The record outlives the tasks and sessions that work on it, anyone in the organization can read it and look at the source again, and it closes only when its source says so.

  A type gives `look`, a block that takes `lookInputSchema` and answers a `LookAnswer` (the facts, or `failed` and a sentence), and `accept`, a block that takes the facts and answers an outcome or null. Any flow reads an item with `readWorkItem`, from a block that declares `workItemResources`. A page shows one with `workItemView` and looks again with `lookAtWorkItem`, from `@flow-state-dev/work-items/browser`.

  Docs: `packages/work-items/README.md` (new: `defineWorkItemType`, `workItems`, `openWorkItem`, `readWorkItem`), reference/kits.md, reference/glossary.md (_Work item_)

### Patch Changes

- 7bc003b: Every GitHub pull request a coding task records gets one work item, shared by every task on it (FIX-3483). It says the pull request's title, state, latest commit and checks, and what each reviewer last said. It keeps up with GitHub after every task on it is cancelled, and closes only when GitHub says merged or closed. One that is closed and then reopened opens again at its next look.

  The `github` kit now needs the `workItems()` kit from `@flow-state-dev/work-items`, and an app without it refuses to start and says so: add `workItems()` to `kits`, beside `workforce(…)` and `github(…)`. A provider you write yourself for `github({ provider })` also needs `call`, which reads GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` give it. `followPullRequest` opens the item after it follows the pull request for the task; when that fails, the run says so in a note and carries on.

  A page reads one with `useView(workItemView<PullRequestFacts>(), { type: "pull-request", key })`; the `PullRequestFacts` and `PullRequestReviewer` types come from the new `@flow-state-dev/github/browser`. _Approved_ means that a reviewer said so, not that GitHub would let it be merged. A pull request recorded before this upgrade gets its item when a run records or follows it again.

  Docs: `reference/harness-runs.md` (_Following a run's pull requests_: the item, and what it says), `reference/github.md` (the kit needs `workItems()`, and `call` on a provider), `reference/kits.md` (what `github` requires), `packages/github/README.md` (`workItems()` in the setup, `PullRequestFacts`), `packages/workstation/README.md` ("The host": the `workItems()` kit)

- Updated dependencies [3786ce5]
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
- Updated dependencies [14d24a2]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [6d7af91]
- Updated dependencies [c57fced]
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
  - @flow-state-dev/client@0.8.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/workforce@0.7.0

---
"@flow-state-dev/github": minor
"@flow-state-dev/work-items": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": minor
"@flow-state-dev/core": patch
"@flow-state-dev/workstation": patch
---

Each commit of a pull request that a coding task opens can be reviewed, mended and reviewed again without anyone asking, until only small things are left (FIX-3538). Then its checks have to pass, and only GitHub says it's merged.

**A reviewer is one block.** The `github` kit has a slot, `reviewers`, keyed by the name a review calls each. The block is given the title, the description, the goal and the changed files with their diffs (`pullRequestDiffSchema`, `PullRequestDiff`), and returns a summary and findings, each with a priority from `P0` to `P3`, a file and a line (`pullRequestReviewSchema`, `PullRequestReview`). It only judges. The kit reads the diff, posts one review of each commit for all of them, always a comment and never an approval, and tells the coding task what it found, so one GitHub account can do everything. A failed reviewer posts nothing, and the user is asked. With no reviewer, an item goes straight to its checks and says that nobody reviewed it.

```ts
export default defineKit({
  name: "my-reviewer",
  requires: [github],
  contributes: () => ({ [github.slots.reviewers]: { security: reviewDiff } }),
  install: () => ({ flows: [] }),
});
```

A pull request gets up to three reviews, and up to five while something serious (`P0` or `P1`) is left. Then the user is asked. When a review finds something and its coding task is gone, or the code comes from somebody's fork, the user chooses: a coding task, themselves, or no more reviews. No coding task is told what a review of a fork found until they do, commit by commit. The `github` kit takes `coding: { flow }`, the worker flow the app's coders run on, for the first of those. An item's orchestrator can review the latest commit once more when the user asks for it.

**A repository that a user's tasks work in, or that their items wait on, is watched.** A pull request opened there from a branch one of their tasks cut starts by itself. Anybody else's gets an item that's for nobody and calls no model until somebody starts it. Work that's blocked by one waits until it's merged, and its user is asked when it closes instead.

**A provider you write yourself for `github({ provider })` also needs `post`**, which sends one JSON body to GitHub for the running user, as `githubSubscriptionProvider` and `operatorGitHub` do.

`defineWorkItemType` takes three more settings: `endsShort`, the outcomes that leave whatever waited without what it waited for; `onWaited`, which runs when somebody's item has to wait on one; and `userOnly`, the fields that only the user an item is for can change. `noticeWorkItem` makes or refreshes an item for work nobody here has, and `isWaitedOn` says whether the running user has an item waiting on one. An item that's blocked starts nothing until what blocks it is done. A judge may answer `back`, an earlier milestone to go back to, and `question`, with the choices, the field the answer fills and, in `also`, fields to set as it's asked, and is told whether it's the `lastRound`. An act may answer `{ failed }`, which asks the user and uses up no round. `openWorkItem` takes `start`, which starts the item it opens.

**Reviewers who aren't on the trusted list are heard by the user, not the coding task.** `githubTrustedReviewers(…).follow(provider, { unlisted })` names the worker who hears them: its conversation with the user gets each review and comment on the pull request, checked and marked as outside text, so its turn can read, recommend and ask and no more. Nothing waits on them, and no coding task hears them unless the user says so. In Workstation it's the lead's main conversation. A bot's plain comments, such as a preview link, and a review with no words are left out. The provider needs the screen `github-unlisted-reviewers`, which `operatorGitHub({ reviewers })` declares.

A worktree's record says where its pull requests are (`pullRequestsIn`) and when its branch was cut (`cutAt`). A `PullRequestFollower` can have `started`, called as a run gets its checkout, and is told `startedOn` and `metadata` of the run.

For Workstation there's a plugin, `plugins/pull-request-reviewer`: `flow-state pack plugins/pull-request-reviewer`, then `flow-state add pull-request-reviewer-1.0.0.fsd-plugin`. It runs on the default model.

Docs: a section, *Reviewing every pull request*, in `reference/github.md` (the slot, what a reviewer is given and returns, the rounds, what the user is asked, `coding`, and `post` on a provider); `reference/kits.md` (the `github` kit's slot and `coding`); the guide *Work items* (`endsShort`, `onWaited`, `userOnly`, `back` and `question`, blocked items, items for somebody else's pull request); `build/webhooks/github-reviews.md` (the app's own reviews reach the coding task without the trusted reviewers list; `unlisted`, and what happens to a review from someone who isn't listed; a fork's review waits for the user); `packages/github/README.md`; `packages/work-items/README.md`; `packages/workstation/README.md` and its page (*Adding a pull request reviewer*)

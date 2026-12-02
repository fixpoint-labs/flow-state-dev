---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
---

An open review of a coding run settles on the work's landing when the task's pull request merges outside it, or when it is accepted after the work reached its base (FIX-3022, FIX-3062).

- The review's stop names what ends it: every pull request recorded on the task, and the one open from the run's branch. When a pull request's news ends the stop, the manager reads again. A pull request of the task's that merged after the review was asked closes the review with no answer, and the task completes; so does finding, on that read, the run's head on its base branch's tip (`WorkspaceHost.baseTip`) when it wasn't there at the ask. Otherwise the review is asked again.
- An accept of a review whose work reached its base after it was asked, by whichever way to land the card offered, lands nothing more: the review settles as accepted with `landed: { kind: "in-base", base, commit }`. A review whose work reached its base with no pull request, and that nobody answers, stays open.
- Whether a merged pull request holds the run's head is asked of GitHub, which has commits the run's checkout never fetched. Only GitHub saying its head lacks the run's head keeps the review; a head that can't be read (no checkout, a removed one, `gh` failing) closes it on the merge.
- Only a landing that appears while the review waits counts. Work already on the base, or a pull request already merged, when the review is asked gets the review as normal: the run holds the credentials that push and merge, so that landing may be its own.
- A review closed unanswered records no accept: the task's output has `review: null` with `landed` set, as an unasked landing has. A merged pull request is `landed: { kind: "pull-request", ..., existing: true, state: "merged" }`, the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
- A pull request the review names that reads closed without merging is dropped from what ends it, and the review is asked again without it. A cancelled task's review never closes as landed.
- `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history. `readPullRequest` also names the branch a pull request merges into (`base`) and when it merged (`mergedAt`).

Docs: packages/harness-manager/README.md (`reviewChanges`: the review closes when the task's pull request merges elsewhere, and an accept of work already on its base settles there); packages/workspace/README.md (`headInBase`, `readPullRequest`'s `base` and `mergedAt`).

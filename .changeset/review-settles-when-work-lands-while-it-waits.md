---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/shift-manager": patch
---

An open review of a coding run closes by itself when the run's work lands without it while it waits (FIX-3022).

- The review's stop names what ends it: every pull request recorded on the task, the one open from the run's branch, and a `landed` event keyed by the run's topic. When one of them ends the stop, the manager reads again. A pull request of the task's that merged after the review was asked, or the run's head reaching its base branch's tip (`WorkspaceHost.baseTip`) after it was asked, closes the review with no answer, and the task completes. Otherwise the review is asked again.
- Whether a merged pull request holds the run's head is asked of GitHub, which has commits the run's checkout never fetched. Only GitHub saying its head lacks the run's head keeps the review; a head that can't be read (no checkout, a removed one, `gh` failing) closes it on the merge.
- Only a landing that appears while the review waits closes it. Work already on the base, or a pull request already merged, when the review is asked gets the review as normal: the run holds the credentials that push and merge, so that landing may be its own.
- A closed review records no accept: the task's output has `review: null` with `landed` set, as an unasked landing has. A merged pull request is `landed: { kind: "pull-request", ..., existing: true, state: "merged" }`, the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
- A pull request the review names that reads closed without merging is dropped from what ends it, and the review is asked again without it. A cancelled task's review never closes as landed.
- The harness kit's new `reviewLanding: { index, everyMinutes? }` option checks each open review's base on its own clock: while a review waits, a schedule in `index` (a schedule index of the app's own: one index ticks one flow, and this one ticks the kit's `harnesses` flow) fires every `everyMinutes` (1 to 60, default 5) and delivers the `landed` event once the base's tip holds the run's head. `harnessManager` takes the same `reviewLanding`. Omitted, a review ends only on its pull requests' news or a person's answer.
- `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history. `readPullRequest` also names the branch a pull request merges into (`base`) and when it merged (`mergedAt`).
- `@flow-state-dev/shift-manager`: the Lab's `scheduleIndexes` takes `reviews`, the file the open reviews' index keeps.

Docs: packages/harness-manager/README.md (`reviewChanges`: the review closes when the work lands elsewhere; the harness kit's `reviewLanding`; the `landed` event); packages/workspace/README.md (`headInBase`, `readPullRequest`'s `base` and `mergedAt`).

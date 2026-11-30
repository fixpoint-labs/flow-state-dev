---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/shift-manager": patch
---

An open review of a coding run settles by itself when the run's work lands without it (FIX-3022).

- The review's stop names what ends it: every pull request recorded on the task, the one open from the run's branch, and a `landed` event keyed by the run's topic. When one of them ends the stop, the manager reads again. A pull request of the task's that merged with the run's head in it, or the run's head on its base branch's tip (`WorkspaceHost.baseTip`), settles the review as accepted with no answer, and the task completes. Otherwise the review is asked again.
- The task shows how it landed: a merged pull request puts `landed: { kind: "pull-request", ..., existing: true, state: "merged" }` on the output, and the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
- A pull request named by the review that reads closed without merging asks the review again without it. A cancelled task's review never settles as accepted.
- The `landed` event is delivered by a check the harness kit runs each time one of the user's polls fires. It reads only the reviews open now, and ends one only when the base's tip holds the run's head. The harness kit adds it to Workforce's polling, so an app that polls (`routines.poll`) has a review settle within one poll interval of the run's commit reaching its base.
- `@flow-state-dev/workforce`: `routines.poll.ticks` takes checks (`PollTick`: `{ name, resources?, run(ctx) }`) run once each time a poll fires, as the poll's user. A check that throws is logged and the poll carries on. The kit's new `pollTicks` slot adds checks there when the app polls.
- `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history; `readPullRequest` also names the branch a pull request merges into (`base`).

Docs: packages/harness-manager/README.md (`reviewChanges`: the review settles when the work lands elsewhere; the `landed` event); packages/workforce/README.md (`routines.poll.ticks`, the `pollTicks` slot); packages/workspace/README.md (`headInBase`).

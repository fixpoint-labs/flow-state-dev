---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/shift-manager": patch
---

An open review of a coding run settles by itself when the run's work lands without it (FIX-3022).

- While a review waits, the manager looks again every `reviewRecheckMs` (new option, default five minutes). A pull request of the task's that merged with the run's head in it, or the run's head on its base branch's tip (`WorkspaceHost.baseTip`), settles the review as accepted with no answer, and the task completes. The task shows how it landed: a merged pull request puts `landed: { kind: "pull-request", ..., existing: true, state: "merged" }` on the output, and the base's case `landed: { kind: "in-base", base, commit }`. `landedOf` reads `in-base`, and the review card's done state says "Landed on <base>".
- A pull request named by the review that reads closed without merging asks the review again without it, as a delivered close does. A cancelled task's review never settles as accepted.
- Each look ends the open review and asks it again, so its stop (and the task's hold) gets a new id each interval, and an answer to the card it replaced is refused. The host's deadline for a user's stop still applies, counted from when the review was first asked.
- `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history; `readPullRequest` also names the branch a pull request merges into (`base`).

Docs: packages/harness-manager/README.md (`reviewChanges`: the review settles when the work lands elsewhere; `reviewRecheckMs`); packages/workspace/README.md (`headInBase`).

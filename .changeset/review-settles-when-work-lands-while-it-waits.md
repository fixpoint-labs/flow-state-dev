---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
---

An open review of a coding run settles by itself when the run's work lands without it (FIX-3022).

- While a review waits, the manager looks again every `reviewRecheckMs` (new option, default five minutes). A pull request of the task's that merged with the run's head in it, or the run's head on its base branch's tip (`WorkspaceHost.baseTip`), settles the review as accepted with no answer, and the task completes. The base's case puts `landed: { kind: "in-base", base, commit }` on the output; a merged pull request leaves `landed` null, as a merge delivered to the review does.
- A pull request named by the review that reads closed without merging asks the review again without it, as a delivered close does. A cancelled task's review never settles as accepted.
- Each look ends the open review and asks it again, so its stop (and the task's hold) gets a new id each interval, and an answer to the card it replaced is refused. The host's deadline for a user's stop still applies, counted from when the review was first asked.
- `@flow-state-dev/workspace`: new `headInBase(cwd, tip)`, the run's head commit when a base tip already has it in its history.

Docs: packages/harness-manager/README.md (`reviewChanges`: the review settles when the work lands elsewhere; `reviewRecheckMs`); packages/workspace/README.md (`headInBase`).

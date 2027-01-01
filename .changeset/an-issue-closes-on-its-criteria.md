---
"@flow-state-dev/work-items": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workspace": patch
"@flow-state-dev/workstation": minor
---

An issue can be handed over with a goal and a coder, and it's worked until its criteria are met (FIX-3537). `workItems({ judgeModel })` installs the type `issue`. Once started, it writes criteria where the user wrote none, plans its tasks, files them with the hired worker in its `coder` field, and judges the finished work against each criterion on a model that never saw it done. Work that falls short goes back to the plan with what's missing. It asks the user when nobody is there to do the work, when a criterion is unclear, and when a try doesn't help three times over. An app's own type named `issue` takes its place.

Criteria may change while the work goes on, and only through a check: an easier version is refused, a second try for the same one asks the user, and a change that's hard to undo is asked about first. The item keeps every version, and its `results` say how each criterion stands, the user's own version included. `answerGoal` is a new action of the `work-item` flow: a proposed goal counts once the user the item is for confirms its exact text there, and no message does that.

`workItems` takes `coding: { flow, changes }`: the worker flow the app's coders run on, and a block that reads what one finished task changed. `codingTaskChanges()` from `@flow-state-dev/harness-manager/kit` is that block for coding runs: the commits and every file's patch, or why they can't be read whole. `workInputSchema`, `workOutputSchema`, `finishedTaskSchema` and `taskChangesSchema` are what such blocks take and answer, and `CodingOptions` is the setting's type. `readRunChanges` from `@flow-state-dev/workspace` takes `context`, the unchanged lines around each change.

`defineWorkItemType` takes three more settings, all optional: `priority` (what a new item has), `work` (a block that reads what a finished item came to, for the item above it) and `escalate` (a block that says whether the user is told or asked about a change; `escalateInputSchema` and `escalateOutputSchema`). `accept`, like the other blocks, can be a function of the installation. A plan's `act` may answer `{ line, after }` for a line that waits for others. An item hears when one under it closes or opens again.

In Workstation, the teammate that leads the team can add an issue and start it, and its coding tasks sit in the conversation of the coder's lead.

Docs: the guide *Work items* under Build gets the type `issue` (its fields, what it asks, how criteria change, how a goal is confirmed, what each step costs in model calls), the settings `priority`, `work` and `escalate`, and lines that wait; `packages/workstation/README.md` and its page get *Handing over an issue*; `packages/work-items/README.md`; `packages/harness-manager/README.md` (`codingTaskChanges`); `packages/workspace/README.md` (`context`); `reference/kits.md` (`coding`)

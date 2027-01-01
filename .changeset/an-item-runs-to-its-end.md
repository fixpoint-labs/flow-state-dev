---
"@flow-state-dev/work-items": minor
"@flow-state-dev/workforce": patch
"@flow-state-dev/github": patch
"@flow-state-dev/workstation": patch
---

Starting a work item now runs it (FIX-3536). An orchestrator writes its plan, takes it through its type's milestones in order, and finishes when the type's `accept` names an outcome. Where the item is, how often each milestone has run and what it asked are on the item, so a run can stop, fail, restart or be taken over, and whoever starts it next goes on from there.

`defineWorkItemType` takes four more settings, all optional: `plan`, `milestones`, `instructions` and `tools`. A milestone has an `act` block, a `judge` block or both, `rounds` (10 when left out) and `afterRounds`: `"ask"`, `"moveOn"` or a block that decides. A judge answers `met`, `notYet` or `cantBeMet`, with a reason; `waits: true` says that running again won't help until something changes. Moving on from a milestone that wasn't met never reads as met. `accept` may also answer `{ notYet }`, which sends finished work back to its plan. `milestoneInputSchema`, `planOutputSchema`, `actOutputSchema`, `judgementSchema` and `afterRoundsSchema` are what those blocks take and return, with the types `MilestoneInput`, `Judgement`, `AfterRounds` and `Accepted` (what `accept` answers).

`fileItemTask`, `changeItemTask` and `itemTasks`, with `itemTaskResources`, let a milestone file tasks with hired workers. A line of the plan has one task however often it's filed, its ending wakes the item, and a refused one says why on the item.

`workItems` takes `model`, which answers a user who writes to an item (`"intent/chat"` when left out), and `contact`, the worker to write to about an item nobody runs. The `work-item` flow has two more actions, `answer` and `message`, and `progress` takes `milestone` and `rounds`.

The private package `@flow-state-dev/workstreams` is gone. A workstream is a work item type with milestones and no source: `defineWorkstream` becomes `defineWorkItemType`, `openWorkstream` becomes an item that's added and started, and a judge answers the three verdicts above instead of names mapped to moves. Nothing reads what it saved.

Docs: the new guide *Work items* under Build also covers plans, milestones, judges, rounds, questions, messages and tasks for hired workers, and holds what `build/workstreams.md` taught, which goes; `packages/work-items/README.md`; `reference/kits.md` (the kit's settings and its `orchestrator` flow); `reference/glossary.md` (*Orchestrator*, *Milestone*, *Judge*, *Verdict*; *Workstream* goes); `packages/workstation/README.md` (an item that's started runs, and writes to the lead teammate about one nobody runs)

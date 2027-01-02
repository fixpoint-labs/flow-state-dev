---
"@flow-state-dev/work-items": minor
"@flow-state-dev/core": patch
"@flow-state-dev/github": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": patch
---

A work item says what the work is for, how far it is, who has it and what it waits on (FIX-3535). Beside its facts and outcome it now keeps a title, a goal, criteria, a priority, its type's own fields, a plan, a progress note, a question, its holder, its links and its history. Items saved before this read as they did, and nothing rewrites them. `status` gains `proposed`, `defined` and `planned`.

`defineWorkItemType` takes four more settings, all optional: `goal` (what a new item is for until someone writes one), `fields` (zod, by name), `parents` (the types it may sit under), and no `facts` and `look` at all, for work with no source outside. A type with a source opens in progress and only its source closes it; one without is added by hand, begins proposed, and a user can close it.

`workItemTools({ types, judgeModel, limit })` gives a model four tools: `readWorkItems`, `addWorkItem`, `changeWorkItem` and `linkWorkItems`. `workItems({ judgeModel })` offers them to workers as the mixin `workItems`, preset `tools`. A model can only propose a goal, and can never close an item. It starts, cancels or reopens one only when the message the user typed asks for it and names that item and no other, which `judgeModel` confirms; otherwise its answer names the button. With `limit`, the tools change one item and those directly under it. The `work-item` flow has the same writes as actions, and its MCP tools leave out the ones only a user may do.

A task whose run records a pull request names the item in its `metadata`, as `workItem:<type>:<key>`: `opened` or `workedOn`. `FollowingRun`, what `onPullRequestRecorded` is given, has `patchMetadata` for it.

In Workstation, the teammate that leads the team has the four tools.

Docs: a new guide, *Work items*, under Build (types with and without a source, who may change what, the tools and `judgeModel`, links, the browser's actions), in place of *Workstreams*; `packages/work-items/README.md`; `reference/glossary.md` (*Work item*, *Goal*, *Holder*, *Orchestrator*); `reference/harness-runs.md` (`patchMetadata`); `packages/workstation/README.md` (what the lead teammate can do with work items)

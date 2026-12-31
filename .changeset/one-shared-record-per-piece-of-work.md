---
"@flow-state-dev/work-items": minor
"@flow-state-dev/workforce": patch
---

A new package, `@flow-state-dev/work-items`, keeps one shared record for each piece of work that lives somewhere else, such as a pull request: `defineWorkItemType` describes a kind of work, the `workItems()` kit goes beside `workforce()`, and `openWorkItem` makes or finds the record from any task (FIX-3481). The record outlives the tasks and sessions that work on it, anyone in the organization can read it and look at the source again, and it closes only when its source says so.

A type gives `look`, a block that takes `lookInputSchema` and answers a `LookAnswer` (the facts, or `failed` and a sentence), and `accept`, a block that takes the facts and answers an outcome or null. Any flow reads an item with `readWorkItem`, from a block that declares `workItemResources`. A page shows one with `workItemView` and looks again with `lookAtWorkItem`, from `@flow-state-dev/work-items/browser`.

Docs: `packages/work-items/README.md` (new: `defineWorkItemType`, `workItems`, `openWorkItem`, `readWorkItem`), reference/kits.md, reference/glossary.md (*Work item*)

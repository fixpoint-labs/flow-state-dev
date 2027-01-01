---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": minor
---

You choose which teammates a teammate can hand tasks to (FIX-3583). *Edit teammate* and *Hire a teammate* have a new list, *Can hand tasks to*, beside the one for coders: tick Maker for Notion Assistant, and a document you ask for becomes a task on Maker whose result comes back to that conversation. Nothing is ticked until you tick it, except for a teammate whose file already lets it, such as Chief of Staff. Before, only coders could be ticked, so such a request was refused and sent as a message nobody could track.

A `createTask` refused with `unknown_assignee` now says the worker isn't one of the filer's delegates, that the user can change that, and that a `tell` is no substitute. A board's `AssigneeRoster` can add such a sentence with `refusalHint(assignee)`. A `workerSettings` fill is also given `saved`, the teammate's settings without what the form has staged.

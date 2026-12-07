---
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
---

A follow-up of a coding task stores the coder it runs on (FIX-3123).

- **A follow-up's stored run settings are its chain's.** A follow-up (`followUpOf`) continues the run of the task it follows up, on the harness, model and plan setting that run froze. Its stored `input` used to name whatever the filing resolved to instead, the conversation's *Code with* pick first, so after the pick moved a follow-up could store one coder and run on another. It now stores what the first task of its chain in its mode stores: its root, or, for a follow-up in another mode than its root's, the earliest follow-up filed in that mode. A follow-up that opens a run of its own, the first in its mode, is filled as any other filing is.
- **A task-input `fill` is told about a follow-up.** `TaskInputFillContext` gains `input`, the filer's fields with the server-owned ones dropped, and `followUp`, set when the filing follows up a task: the task it names (`of`) and the board both are on (`get`, `list`). Its type is `TaskInputFollowUp`.

Docs: packages/workforce/README.md (the `fill` context's `input` and `followUp`), packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a follow-up stores its chain's run settings)

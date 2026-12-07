---
"@flow-state-dev/harness-manager": patch
---

A coding task filed under a *Code with* pick stores the plan setting its run takes (FIX-3138).

- **A pick-filed task stores `plan`.** A task filed under a conversation's pick used to store the pick's harness and model and no `plan`, though a pick of a plan harness (`access: "read-only"`) runs every task as a plan run. It now stores the plan setting the picked harness implies, `true` for a plan harness and `false` for any other, as a task filed on the kit's default already did. The pick's own `plan` value stays unread.
- **A worker's `lock:` compares the plan a task runs with, at filing too.** The filing check compared the stored `plan` alone, so a worker locked to `plan: true` refused a task on a plan harness that stored none as one that "asked for false", while its claim would have taken it. Both now compare the resolved setting: always on for a plan harness, else the task's own.

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a task filed under a pick stores harness, model and plan; a lock compares the plan the run takes)

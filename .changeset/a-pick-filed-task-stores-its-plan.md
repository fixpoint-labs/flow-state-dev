---
"@flow-state-dev/harness-manager": patch
---

A coding task filed under a *Code with* pick stores the plan setting its run takes (FIX-3138).

A task filed under a conversation's pick used to store the pick's harness and model and no `plan`, though a pick of a plan harness (`access: "read-only"`) runs every task as a plan run. It now stores the plan setting the picked harness implies, `true` for a plan harness and `false` for any other, as a task filed on the kit's default already did. The pick's own `plan` value stays unread. A worker whose `lock:` says `plan: true` used to refuse such a filing as one that "asked for false"; it now takes it.

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (a task filed under a pick stores harness, model and plan)

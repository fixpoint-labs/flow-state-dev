---
"@flow-state-dev/teammates": patch
"@flow-state-dev/app": patch
---

Plugin Manager and Plugin Builder see every slot a plugin can fill on the running server, Teammates' own and other plugins', and the shape each fill takes, so a plan only names slots that exist (FIX-3335). App hosts can list the same slots with `listSlots(kits, fill)` from `@flow-state-dev/app/host`.

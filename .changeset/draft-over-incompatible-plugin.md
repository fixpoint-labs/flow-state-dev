---
"@flow-state-dev/app": patch
---

A plugin draft can now be shown and applied over an installed plugin that this version refuses (FIX-3438). Showing the change used to check the installed copy's version range and stop with "not compatible: plugin … runs on flow-state-dev …", so the draft that fixed the range had no Apply. The draft's own range is still checked.

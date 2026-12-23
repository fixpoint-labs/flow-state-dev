---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A kit's `contributes` is handed `hasSlot(slotKey)`, which says whether an installed kit declares a slot (FIX-3345). A plugin that also runs beside a version of the other kit without that slot can fill another one there, where filling it would have been refused.

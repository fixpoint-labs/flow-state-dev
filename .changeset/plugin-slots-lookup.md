---
"@flow-state-dev/teammates": patch
"@flow-state-dev/app": patch
---

Plugin Manager and Plugin Builder look up where a plugin can plug in, rather than going by a list in their skills (FIX-3335). `listPluginSlots` lists every slot on the running server: Teammates' own, and those other installed plugins declare. For each slot it gives the key a kit's `contributes` fills, the kit that declares it and whether that kit is a plugin, whether the slot is keyed, a list or hooks, whether the page draws its fills, whether it must be filled, the files that fill it, a hooks slot's points, and what fills it now. `readPluginSlot` gives one slot's fill shape as JSON Schema. Plugin Manager calls `listPluginSlots` before it plans a plugin.

`@flow-state-dev/app/host` exports `listSlots(kits, fill)`, which reads those slots off the same merge `createFlowState({ kits, fill })` makes.

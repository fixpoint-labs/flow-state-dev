---
"@flow-state-dev/workstation": patch
---

Plugin Builder names what a plugin stores after the plugin, such as `my-plugin/notes`. Before, its example stored under a bare `notes`, and two plugins that both did so shared one record. A plugin you already use keeps its names: changing one makes it start empty. FIX-3584

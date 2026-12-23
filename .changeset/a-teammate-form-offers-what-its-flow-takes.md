---
"@flow-state-dev/workforce": patch
"@flow-state-dev/teammates": patch
---

*Edit teammate* offers only the settings the teammate's flow takes (FIX-3423). Saving a *Preferred coder* for Plugin Manager, whose flow has none, failed and wrote nothing; the coding part of the form is no longer drawn for it. The same goes for the look and the model of a teammate on a plugin's own flow: name `icon`, `color` and `model` in the flow's `showSettings` to have the form offer them.

A roster entry carries `shownSettings`, the names of the settings its flow shows, set on that worker or not.

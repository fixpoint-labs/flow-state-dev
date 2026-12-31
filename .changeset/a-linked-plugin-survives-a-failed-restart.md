---
"@flow-state-dev/app": patch
---

A bad setting no longer keeps the app down when a plugin is loaded with `link`, or when a plugin's files changed since the last start: the setting is undone and the app starts again (FIX-3400). Linked plugins stay on after a failed restart. `link` also takes a plugin that reads files of the folder, such as `AGENTS.md`; before, that plugin was refused at every start.

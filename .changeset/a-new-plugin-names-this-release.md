---
"@flow-state-dev/app": patch
"@flow-state-dev/teammates": patch
---

Plugin Builder writes a new plugin's Flow State range from the running version, so a plugin it builds loads on the release that built it. Before, its instructions named a fixed range, which the next release refused. `@flow-state-dev/app/host` exports `pluginHostRange()`, the range a plugin written on this version names. (FIX-3400)

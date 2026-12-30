---
"@flow-state-dev/workstation": minor
"@flow-state-dev/app": minor
"@flow-state-dev/workforce": minor
---

A model turned on or added under **Enabled models** in Settings can be given to a teammate at once, with no restart (FIX-3440). A restart is still asked for when the same save changes anything else, when the settings file is edited by hand, or when the page wasn't opened from the address Workstation printed at start.

- `appAdmin` and `opened.admin` take `live: { settings, apply }`: the app's own settings that apply as soon as they are saved through the guarded admin flow (`app-admin-guarded`, action `saveSettings`), which needs the start secret as a restart does. `apply` gets the merged settings after a save that changed only those. A save through `app-admin` still waits for a restart.
- The workforce kit's `hire.models`, and `openWorkstation`'s `models`, take a function as well as a list, asked each time.

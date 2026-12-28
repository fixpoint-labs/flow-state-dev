---
"@flow-state-dev/teammates": minor
"@flow-state-dev/app": minor
"@flow-state-dev/workforce": minor
---

A model added to **Models a teammate can be given** in Settings can be given to a teammate at once, with no restart (FIX-3440). A restart is still asked for when the same save changes anything else, or when the settings file is edited by hand.

- `appAdmin` and `opened.admin` take `live: { settings, apply }`: the app's own settings that apply as soon as they are saved. `apply` gets the merged settings after a save that changed only those.
- The workforce kit's `hire.models`, and `openTeammates`' `models`, take a function as well as a list, asked each time.

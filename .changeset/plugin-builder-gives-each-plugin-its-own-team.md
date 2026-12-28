---
"@flow-state-dev/teammates": patch
---

Plugin Builder puts a new plugin's teammates in a team of the plugin's own, with its `TEAM.md`, so their ids are `<team>.<id>` (FIX-3429). Before, every plugin's teammates joined the built-in team as `teammates.<id>`, and two plugins with a teammate of the same name stopped Teammates from starting. A plugin made to extend another plugin's team, or made for a team you already have, still adds its teammates to that team. Plugins already written keep working as they are.

---
"@flow-state-dev/teammates": patch
---

The teammates a plugin adds are together in the sidebar, in a *From plugins* section under the plugin's name, which folds away (FIX-3414). A role label there leaves out the plugin's name, and an empty conversation suggests asking one of your own team before a plugin's teammate. An app leaves it out with `teammatesSidebar().without(teammates.slots.sections, "plugins")`. Alt+↑ and Alt+↓ step through the teammates in the order the sidebar shows them.

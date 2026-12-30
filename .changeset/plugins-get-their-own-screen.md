---
"@flow-state-dev/app": patch
"@flow-state-dev/workstation": patch
---

Plugins have their own screen in Workstation, opened from the rail beside Settings (`?screen=plugins`) (FIX-3265). Each plugin shows its version, what it adds (rail tabs, pages, teammates), whether it is on, who needs it, and a plugin that won't load is marked with its reason. A switch, Remove or turn-on waits in one bar until *Review and restart*. Picking a plugin opens a panel with its own settings, the plugins it needs and the enable it is held to. *Install plugin* opens a dialog that shows a pack's or git address's name, version, files and install-script switches before *Install and restart*. Settings is split into sections (Team, Models, Accounts, Coding, Developer), shown one at a time, with one bar that counts unsaved changes and saves them together. The desktop's Plugins menu and a dropped pack open the new screen; `plugins=open` is gone.

The app kit's plugin list (`ListedPlugin`) now carries each plugin's `version`, `description`, `needs` (the plugins it depends on) and `enabled` (its tree hash and source), and `usePluginChanges` adds `exportPlugin`.

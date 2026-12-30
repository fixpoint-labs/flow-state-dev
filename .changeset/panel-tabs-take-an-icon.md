---
"@flow-state-dev/workstation": patch
---

A plugin's tab in a teammate's right panel can have an icon: a `panelTabs` fill takes `icon`, one of the names a page's tab takes, and without one the tab is still its title's first letter (FIX-3434). `volume` is a new name on that list, for sound. An older Workstation refuses a plugin that names a panel tab icon and won't start with it installed, so update Workstation first.

Docs: Workstation plugins page (Slots table: `icon?` for `panelTabs`; Panel tabs: name an icon, and the letter only without one).

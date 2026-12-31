---
"@flow-state-dev/workstation": minor
---

The sidebar now has two lists, each opened from the rail: *Direct Reports*, for the teammates you talk to all the time, and *Sessions*, for the ones you turn to for a piece of work. Each teammate is in the list its own `userSession` names (`ongoing` or `as-needed`), and *Hire* and *Edit* have a **List** field that sets it. This replaces *Team* and *Experts*, which guessed from whether a teammate hands work on. A new hire starts under *Sessions*, and so do Researcher and Writer; the team's lead and Plugin Manager are under *Direct Reports*. Changing the list of a shipped or a plugin's teammate is an edit like any other: it saves your own copy, which *Reset* removes (FIX-3460).

The rail always shows, with the team's lead pinned to it. Drag its items into the order you want, or move the focused one with Alt+Shift+↑/↓; pins and the other items are ordered separately.

For plugins: state `userSession` in each teammate's `WORKER.md`, or it goes under *Sessions*. The built-in `contributors` section is gone: `workstationSidebar().without(workstation.slots.sections, "contributors")` now names no section. A plugin's `sidebars` keys `direct-reports` and `sessions` are reserved; `team` no longer is.

Docs: Workstation plugins page (built-in sections and the sidebar's lists; `userSession` in a plugin's teammate) and the Workstation page (Direct Reports and Sessions, List in Hire and Edit, ordering the rail).

---
"@flow-state-dev/teammates": minor
---

Teammates' left side can hold more than one sidebar, picked from a rail, and the right panel has its own rail (FIX-3272).

- **A plugin's own sidebar:** `teammates.slots.sidebars` (keyed by id: `title`, optional `order`, and `entry`, the module whose default export is the sidebar's body) adds a whole sidebar beside the default one. Sidebars go lowest `order` first, after the default one.
- **The default sidebar** is today's: the team, Contributors, and every plugin's section (`teammates.slots.sections`).
- **The rail** shows only when there is more than the default sidebar to show: a plugin's sidebar, or a pinned teammate. It holds the Teammates mark, the pins, one icon per sidebar (Team first, each plugin's sidebar below a divider, drawn as its title's first letter), and Settings. Folded or on a narrow window, the rail is always there, as the way back into the panel. Without a rail, Settings and the fold sit in the panel's header.
- **Pin a teammate** with the pin on its conversation's header; unpin it there too. Nothing is pinned to start. A pin or a sidebar's icon carries a dot when something it holds waits on you.
- **Keys:** Alt+0 opens the first pin, Alt+1 to Alt+9 the sidebars.
- **The right panel's** Tasks, Pull requests and Routines are icons on a rail at the far right. Clicking the open one folds the panel.
- Pins, the open sidebar and both folds are kept in this browser.

Docs: the Teammates guide's screen tour describes the rail, pins and both folds; the plugin page describes the three ways to add to the sidebar (a sidebar, a section, a section's item) and the sheets they open.

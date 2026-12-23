---
"@flow-state-dev/teammates": patch
---

A plugin can add a page: a screen of its own in Teammates' main area, with a tab on the left rail (FIX-3345). Fill `teammates.slots.pages` with `{ title, entry, order?, icon?, waiting?, rail? }`. The page's address names it and the item it was opened on, so a reload, a link and Back return to the same record. A plugin's screens open one with `openPage(key, item?)`. Tabs take one of Teammates' icons by name, and `waiting: "<flow>/<view>"` puts a count of what waits on the user on the tab. A sidebar can name the page it `opens`, and sidebars and sections are now drawn with `openPage`, `openTeammate` and the open `page` (`TeammatesSidebarProps`). ⌘K finds plugins' tabs too, and puts a name before a role or an id that mentions the same word. Tabs that don't fit the window's height are under *More* on the rail, by name, with what waits in them added up.

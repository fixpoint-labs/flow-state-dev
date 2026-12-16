---
"@flow-state-dev/teammates": patch
---

Teammates' left side is a rail beside a list panel, and the right panel has its own rail (FIX-3272).

- **The rail** holds the Teammates mark, the teammates you pinned, one icon per sidebar tab (Team first, then each plugin tab below a divider, drawn as its title's first letter), and Settings. It never folds.
- **The list panel** shows the list of the rail tab that is open: Team (the team, with Contributors under it) or one plugin tab. Clicking the open rail tab folds the panel; any other opens it on that tab. On a narrow window it starts folded and opens over the conversation.
- **Pin a teammate** with the pin on its conversation's header; unpin it there too. The first teammate is pinned until you change your pins. A pin or a rail tab carries a dot when something it holds waits on you.
- **Keys:** Alt+0 opens the first pin, Alt+1 to Alt+9 the rail's tabs.
- **The right panel's** Tasks, Pull requests and Routines are icons on a rail at the far right. Clicking the open one folds the panel.
- Pins, the open rail tab and both folds are kept in this browser.
- **Plugins:** a sidebar tab's body no longer gets a `collapsed` prop (`TeammatesTabProps` is removed): a tab's body is never drawn while the panel is folded.

Docs: the Teammates guide's screen tour describes the rail, pins and both folds; the plugin page drops `collapsed` from what a tab's body receives.

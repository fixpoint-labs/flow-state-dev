---
"@flow-state-dev/workstation": minor
"@flow-state-dev/workforce": patch
---

A task's screen in Workstation says how its pull request stands on GitHub (FIX-3484). The badge has the number and what needs you first: *Merged* or *Closed*, *Checks failing*, *Changes requested*, *Draft*, *Open*. Press it for a panel with the title, the checks, what each reviewer last said, how old that is, and *Refresh*. It keeps up by itself, says the same on every task that worked on that pull request, and stays after a task is cancelled. A pull request recorded before this upgrade keeps its link to GitHub until a run records it again.

A task that waits on its pull request now says *Waiting on PR* where it said *PR open*. The *Pull Requests* tab and the badges on cards still say what each task's run last saw. `@flow-state-dev/workforce/browser` exports `ageInWords`, the words a time ago is said in.

Docs: the Workstation page (a finished task's screen: the badge and its panel; *PR open* is now *Waiting on PR*)

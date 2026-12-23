---
"@flow-state-dev/teammates": patch
---

A plugin's screens can open what they show (FIX-3398). A sheet, a panel tab and a button under a reply are each drawn with `TeammatesLinks`: `openTeammate(workerId)` opens a teammate's conversation, `openTask({ sessionId, taskId })` opens a task, and `openSheet(key, item?)`, which a sheet didn't have, opens a sheet. A task that no longer exists says so, where its popup read "Not started yet."

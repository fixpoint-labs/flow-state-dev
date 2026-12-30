---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

A task's popup in Workstation is one sheet with one button (FIX-3461). It shows what was asked, where the work is, then what the last finished run came back with: its words, checks, screenshots and files, the same for a task on a pull request as for one on a branch. The one button says what a press does: *Send*, *Answer*, *Accept*, *View PR #n*, *Push to PR #n*, *Try again* or *Let it start*, and *Ask for changes* once you type. *Accept* ends a task on a branch and leaves the branch as it is: **Merge locally** and **Open a PR** are gone from the popup.

harness-manager keeps each coding task's latest finished result in a `task-results/**` collection, and the coding board view answers it as `result` on the task `taskId` names. The words and checks stay. The screenshots are deleted when the task ends. With the `harnesses` kit that includes a task you stop; one a teammate cancels itself loses them when its board's next coding run finishes.

Plugins can add a section under a task's result with the new `resultSections` slot. It is handed the task's `sessionId` and `taskId`, and one that throws takes nothing else on the sheet with it.

Text that replaces other text of the same length in a card is now drawn. Before, a card could keep showing the old words until it was reopened.

Docs: the Workstation plugins page (its slot table, and a short *Result sections* part), and the Workstation page's words on finishing a task; `packages/harness-manager/README.md` (`result` on the coding board view's named task).

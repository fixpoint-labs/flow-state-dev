---
"@flow-state-dev/workspace": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/workstation": minor
---

A coding task that changes no code can work in a temp folder (FIX-3506): file it with `workIn: "temp-folder"`. It gets an empty folder of its own in place of a worktree, so nothing is checked out, no setup command or check runs, and uncommitted changes don't stop it. It is told where the project is and reads it there. Claude Code and Codex are held to writing in the folder; Cursor can't be, so it is only told. The task's output names the folder in `path`. The folders are kept under `.temp` in the runs folder, and once there are more than 50 the oldest that nobody used for 30 days go, so a `taskSettled` hook copies what has to last. A run source can answer the same with `{ kind: "folder" }`.

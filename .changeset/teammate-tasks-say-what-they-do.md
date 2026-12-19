---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/teammates": patch
---

A teammate's task now says what it is doing while it runs, as a coding task already did (FIX-3334). A worker's task turn keeps its row's `statusNote` on its activity: *Thinking…* as the turn starts, then each tool call it makes (*Reading …*, *Editing …*, *Using <tool>*), at most one write per 30 seconds, fenced by the turn's claim. A note the model writes with `reportProgress` still stands, and a turn that resumes after a suspension notes again. Before this, a teammate whose model never called `reportProgress` left the note empty, and its task card read *Starting…* for the whole run. Workforce's `taskProgress` mixin starts it before each model call; orchestration's `createReportProgress` gains `notesActivity(ctx)` for a flow of its own, and the note's wording and throttle (`progressNoteOf`, `throttledNotes`, `PROGRESS_NOTE_MS`) move from harness-manager into orchestration, shared by both. `PROGRESS_NOTE_MS` is still exported from harness-manager's root.

In Teammates, each task card in the panel now leads with who does it: the teammate's own bot for a teammate's task, and the harness's mark (Claude Code, Codex, Cursor) for a coding task, which also replaces the terminal tile on a coding task's card in the conversation.

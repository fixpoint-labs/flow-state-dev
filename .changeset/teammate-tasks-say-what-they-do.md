---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/teammates": patch
---

A teammate's task now says what it is doing while it runs, as a coding task already did (FIX-3334). Its status note reads *Thinking…* as the turn starts, then follows each tool call it makes, whether or not the model reports progress itself; a note the model writes with `reportProgress` still stands. In Teammates, each task card leads with who does it: the teammate's bot, or the harness's mark (Claude Code, Codex, Cursor) for a coding task. `PROGRESS_NOTE_MS` is no longer exported from `@flow-state-dev/harness-manager`, with no replacement: drop the import.

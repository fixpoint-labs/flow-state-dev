---
"@flow-state-dev/core": minor
"@flow-state-dev/codex": patch
"@flow-state-dev/cursor": patch
"@flow-state-dev/harness-manager": patch
---

A coding task on Codex or Cursor now starts with one line saying nothing checks what the run reads from outside by itself, such as a pull request comment read with `gh` (FIX-3452). A harness that can't warn its model beside such text lists what in `readsUnchecked` on its harness value (`["the web", "MCP tools"]`), and the harness manager adds the line. Docs: the Codex and Cursor pages.

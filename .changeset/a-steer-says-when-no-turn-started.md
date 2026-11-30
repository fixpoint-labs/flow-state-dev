---
"@flow-state-dev/orchestration": patch
---

The Inbox client's `board(at).steer(id, message)` now resolves to the board's note when the words were kept but no turn could start for them, and to `undefined` otherwise (FIX-2863). It resolved to nothing before, so a screen could only say the words were sent. Callers that ignore the result are unaffected.

Docs: packages/orchestration/README.md (the Inbox client's `steer` line, if it names its return)

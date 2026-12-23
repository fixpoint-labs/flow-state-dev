---
"@flow-state-dev/workforce": patch
"@flow-state-dev/orchestration": patch
"@flow-state-dev/harness-manager": patch
---

Every review, comment and check that arrives while a coding task is open reaches the task, in order (FIX-2994). Before, only the first of several was read, and the rest were refused while marked delivered. A message the task has no room for now ends `refused` in the message log, with the reason. A flow of your own asks for the same with `messageReceivedEntry({ steersOpenTask: true })`.

Docs: apps/docs/docs/reference/harness-runs.md

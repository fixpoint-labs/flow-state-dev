---
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": patch
---

Workstation's right panel shows the Routines tab only on a teammate that can save routines of its own (FIX-3557). Each entry of `roster()` says so as `managesRoutines`: true when the worker's `tools` name `saveRoutine`, or, with no `tools` line, its `mixins` pick `routines: [tools]`.

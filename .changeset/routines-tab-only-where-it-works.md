---
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": patch
---

Workstation's right panel shows the Routines tab only on a teammate that can save routines of its own (FIX-3557). Each entry of `roster()` says so as `managesRoutines`: true when the worker's flow carries the routines mixin, which gives every worker on it the routine tools.

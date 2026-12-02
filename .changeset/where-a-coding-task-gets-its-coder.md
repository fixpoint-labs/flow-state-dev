---
"@flow-state-dev/harness-manager": patch
---

Where a coding task's harness, model and plan come from, said once for the harness kit (FIX-2878).

A coding task's harness, model and plan are its run settings, and only the server writes them, at filing: a task filed from inside a coding run carries that run's, and any other carries the kit's default (`defaultHarness`, its `defaultModel`, and the plan setting it implies). A task carrying none runs on its worker's `harness:` line, then the kit's `defaultHarness`. The first claim freezes them for the task's whole life. A worker's `lock:` refuses a task that differs on a locked field, by name, at filing and at claim; it never swaps the task to fit.

Docs: apps/docs/docs/catalog/harnesses/index.md, "Slots it opens" (whose `defaultHarness` line reads as if a worker's `harness:` decides): this sentence on where a coding task's harness, model and plan come from, in that order, and the lock.

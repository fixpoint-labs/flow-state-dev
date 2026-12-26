---
"@flow-state-dev/core": patch
---

A block with two or more `.connectOutput()` calls raises `blockCompleted` once, with the output its `execute` returned (FIX-3400). It raised the point once per `.connectOutput()`, so its fills ran again on a mapped value they were not written for.

Docs: none.

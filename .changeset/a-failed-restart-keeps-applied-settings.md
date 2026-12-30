---
"@flow-state-dev/app": patch
---

A restart that fails no longer takes back settings that were already in use (FIX-3400). A setting that applied as you saved it, such as a model turned on, stays; only what was saved and still waiting for the restart goes back.

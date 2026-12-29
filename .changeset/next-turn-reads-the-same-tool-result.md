---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A tool with a `mapModelOutput` mapper now reads the same to the model on later turns as it did when it ran, where history sent the tool's raw output before (FIX-3400).

Docs: the Generators reference's `mapModelOutput(mapper)` row can say the model reads the mapped string on later turns too.

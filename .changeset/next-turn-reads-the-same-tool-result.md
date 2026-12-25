---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A tool with a `mapModelOutput` mapper now reads the same to the model on later turns as it did when it ran (FIX-3400). History replayed the tool's raw output as JSON instead of the mapped text, so a tool that shortened its result for the model sent all of it on every later turn. The text recorded when the tool ran is what history replays.

Docs: the Generators reference's `mapModelOutput(mapper)` row can say the model reads the mapped string on later turns too.

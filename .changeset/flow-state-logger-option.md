---
"@flow-state-dev/engine": minor
---

`createFlowState({ logger })` sets where the runtime's logs go: every action and block trace, at `info`, and its warnings and errors. The console stays the default. Given here, the logger is in place before the first action runs, which one set on `getRuntime()`'s config afterwards is not.

Docs: the `createFlowState` options reference gains `logger`.

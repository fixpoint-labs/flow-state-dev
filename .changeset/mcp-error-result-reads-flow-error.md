---
"@flow-state-dev/mcp": minor
---

`toolResultFromExecution` reads a failed result's text from `result.error.message` (FIX-3099). `ExecutionResult.error` is a `FlowError`, so typed callers see no change. An untyped caller that passed a string or a plain object as `error` no longer gets it stringified: pass a `FlowError`.

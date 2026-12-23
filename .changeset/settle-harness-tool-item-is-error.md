---
"@flow-state-dev/core": minor
---

`settleHarnessToolItem` from `@flow-state-dev/core/harness` takes `isError` instead of `error`, and uses the result's `output` as the error message (FIX-3400). `harnessToolErrorText` is that text, for an item you build yourself.

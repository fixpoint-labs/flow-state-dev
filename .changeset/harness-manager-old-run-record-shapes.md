---
"@flow-state-dev/harness-manager": patch
---

A coding run's record is read only under its folded mode key, and `RunRecordState` no longer declares the unused `source` field (FIX-3099): a record stored under the task's unfolded spelling of its mode is not found, and the run starts a new record.

---
"@flow-state-dev/engine": patch
---

`@flow-state-dev/engine/host` exports `serializeActiveRequestRow` and `deserializeActiveRequestRow`, the column codec for an active-request registry row. A store adapter can use them instead of writing its own.

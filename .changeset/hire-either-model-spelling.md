---
"@flow-state-dev/core": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/teammates": patch
---

Hiring or editing a worker takes a listed Anthropic model with its version spelled either way (`5-6` or `5.6`), as model calls already do (FIX-3430). Other makers' ids, and ids that name a gateway, match only as listed. `@flow-state-dev/core/helpers` exports the comparison as `sameModel`.

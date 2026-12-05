---
"@flow-state-dev/orchestration": minor
---

`@flow-state-dev/orchestration/internal` no longer exports `openLeaseRenewalScope` or `taskListEntriesFor`, which nothing outside the package used; use `withLeaseRenewalScope` and `taskListEntriesOfBoard` (FIX-3099).

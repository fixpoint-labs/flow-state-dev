---
"@flow-state-dev/orchestration": minor
---

`@flow-state-dev/orchestration/internal` no longer exports `openLeaseRenewalScope` or `taskListEntriesFor`, which nothing outside the package used; use `withLeaseRenewalScope` and `taskListEntriesOfBoard`. The root no longer exports the `RecentMessage` type, which only the skill evaluator reads (FIX-3099).

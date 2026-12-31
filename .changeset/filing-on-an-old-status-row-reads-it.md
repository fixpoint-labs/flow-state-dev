---
"@flow-state-dev/orchestration": patch
---

Filing a task that depends on a task stored under a status from before the rename (`in_progress`, `pending`, …) no longer throws on a durable board whose store checks writes against the task schema. The filing read that dependency by writing it back unchanged, and the store refused the old status. The old row is read as stored and left as stored: it is not migrated, and its status is never read as a current one (FIX-3502).

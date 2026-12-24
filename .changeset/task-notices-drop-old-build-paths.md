---
"@flow-state-dev/orchestration": minor
---

Task notices drop what no board writes (FIX-3400):

- `TaskCollectionRef.filerOf` is removed. Read `task.filer?.sessionId` for who filed a task.
- `NoticeEnding` and `taskSettledInputSchema` no longer have the `retried` ending or the `question` field. A handler that switches on `ending` can drop its `retried` case.
- A `createTask` call replayed from a request that started on 0.3.0 or earlier now answers `already_open` and names its task, while that task is still open.

---
"@flow-state-dev/orchestration": minor
---

Task notices drop what no board writes (FIX-3400):

- `TaskCollectionRef.filerOf` is removed. Who filed a task has one answer, `task.filer?.sessionId`, on every board: read that.
- `NoticeEnding` and `taskSettledInputSchema` have three endings: `completed`, `errored` and `cancelled`. `retried` is gone, since a failure that runs again sends no notice, and so is the `question` field, which was never filled. A handler that switches on `ending` can drop its `retried` case.

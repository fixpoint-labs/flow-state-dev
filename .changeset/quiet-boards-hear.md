---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
---

Workforce sends midway questions through `workforce.slots.hooks.midwayQuestionAsked`. Move any custom `DeclaredDelivery.onMidwayQuestion` logic to a fill that receives `{ boardId, task, holds }`. The collection method `tellMidwayQuestions` is removed. Keep sends idempotent by hold ID because a replay can deliver the same question again.

A failed task whose notice ages out in the filing conversation now reaches the Error Reporter (FIX-3143).

---
"@flow-state-dev/workforce": patch
---

Old stored shapes of tasks and coordinator requests are no longer read (FIX-3099): a task stored without its project stamp is filed and handed no project rather than its conversation's, a filed cascade owed with no ending time cancels every open piece of its task rather than guessing that time from its due time, and a coordinator request held in flight without its conversation's recent lines is refused.

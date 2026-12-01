---
"@flow-state-dev/harness-manager": patch
---

Read a coding run's review rounds in the browser (FIX-3028).

- **`reviewRounds(items)`** on `@flow-state-dev/harness-manager/browser` splits a run session's items into review rounds. A revise continues the same request, so a round ends at its review stop, not at its request. Each round carries its items and its stop, or `null` while it has not stopped. Items after the last stop with no message (a landing after Accept) belong to the round they follow. A stop is a `ReviewStop`: its suspension item, the board's hold id for it (`holdId`, the same id `suspensionHoldId` gives), the request it stopped in, and its review read with `reviewDetail` (`null` when the stop's data isn't a review's).
- **`latestReviewStop(items)`** is the run's latest review stop, the one a review card answers, or undefined before the first. A run sent back for changes stops again, and the latest wins even when its data can't be read.

Docs: packages/harness-manager/README.md (the browser entry's readers)

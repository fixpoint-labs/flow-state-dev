---
"@flow-state-dev/client": minor
---

`refreshSessionWindow` is removed from `@flow-state-dev/client` (FIX-3099). Nothing called it. To read a window again to the session's end, call `readSessionTail` for a fresh window, or `readSessionEarlier`, which also reads on to the end; a view that follows the session takes new items from `sessionFeed`.

---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

A plugin's screen can no longer blank the page it is on (FIX-3415). One that throws `null` or `undefined` is drawn as stopped, one that waits for something that never comes shows the placeholder, and one that throws as it goes away (an effect's cleanup) leaves the page standing.

For the last, an app puts `UiFillArea` (from `@flow-state-dev/app/react`) around each part of its page that fills come and go in, so only that part is drawn afresh. `UiSlot` has one of its own, and `UiRenderers` is one around everything under it.

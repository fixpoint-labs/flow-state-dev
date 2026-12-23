---
"@flow-state-dev/teammates": patch
---

A flow can draw its own main content in Teammates (FIX-3278). Fill `teammates.slots.contentTabs` with `{ title, entry, order?, flow?, worker?, first? }`: the screen is a tab beside the conversation of each teammate on that worker `flow`, or of that one `worker`. With `first`, the teammate opens on it. The component gets `workerId`, `sessionId`, `item`, the links, and `Conversation`, the teammate's whole conversation to draw inside the screen (`TeammatesContentTabProps`). `openTeammate(workerId, { tab, item })` opens a teammate on one of its tabs, and the address keeps both.

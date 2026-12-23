---
"@flow-state-dev/teammates": patch
---

A plugin's screen can import `@flow-state-dev/workforce/browser` (FIX-3412): `rosterView`, `inboxViewRef`, `createWorkforceClient` and the rest, to read the team, its tasks and its conversations and to message a teammate. A plugin that imports it doesn't load on an earlier Teammates.

---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/workforce": minor
---

A user can close a session with a worker without losing it (FIX-3168): `closeSession(sessionId)` on the workforce client marks it, each entry of `workerSessionsViewRef()` says whether it is `closed`, and `send` opens a closed one again. The view's `waiting` is removed: read what waits on the user in each session from `inboxViewRef()`.

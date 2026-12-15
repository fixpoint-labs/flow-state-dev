---
"@flow-state-dev/app": patch
---

`writeKeys(from, entries, scope)` saves several keys to the install's `.env` in one locked, atomic write: the batch lands whole or not at all. The Settings screen's keys route now uses it, so a save that fails partway no longer leaves some of its keys written. `writeKey` is its single-key case. (FIX-3239)

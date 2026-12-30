---
"@flow-state-dev/engine": patch
"@flow-state-dev/client": patch
---

A speech request that passes its 15-second limit is now stopped (FIX-3463). The signal given to a voice provider's `speak()` aborts at the limit, where the engine only stopped waiting and the request ran on. The debug listing of a session's collection finds a name in any case, as the listing of stored records does.

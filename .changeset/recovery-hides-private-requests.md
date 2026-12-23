---
"@flow-state-dev/engine": patch
---

The retry and continue routes no longer say that a request they never run again, such as a webhook's, exists (FIX-3400). They could answer `409` with its status, or `400` naming the flow that owns it. They now always answer `404`, the same as for an id nobody has used, as the resume route already did.

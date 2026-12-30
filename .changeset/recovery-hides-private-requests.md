---
"@flow-state-dev/engine": patch
---

The retry, continue and resume routes no longer say that a request they never run again, such as a webhook's, exists (FIX-3400). They answer `404`, the same as for an id nobody has used, where they could answer `409` with its status or `400` naming the flow that owns it. One answer stays: where the app authenticates, a request's own user still gets `409 migration-required` for one stored with no organization.

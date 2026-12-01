---
"@flow-state-dev/engine": patch
---

A run carries one principal, set at the door (FIX-2942). `host.resolvePrincipal` now returns a `Principal` (exported from `@flow-state-dev/engine/host`): the user and organization as before, plus `resolvedBy`, the identity of the resolver that answered with the settings the host applied. Dispatch, sub-flows, owner runs, wakes, schedules and webhooks carry it unchanged. A schedule that names a real person runs as that person. A retried request runs under the original's `resolvedBy`.

The owner check that request-control routes, request listings and a view's session reads apply is now exact on user, organization and tenant. A request record from before organizations has no organization to compare, and none is read for it from its session, so it is no one's: its owner gets `409 migration-required` and anyone else the unknown-id answer.

Docs: the authentication reference (the principal's `resolvedBy` and the one owner comparison).

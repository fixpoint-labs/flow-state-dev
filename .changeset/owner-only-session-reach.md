---
"@flow-state-dev/engine": minor
---

Reaching another session is decided by its owner alone (FIX-2942). A run reaches the sessions its owner (user, organization and tenant) holds, whoever opened the session it runs in and whatever started it: a worker session a host opened for a user reaches that user's other sessions, and schedules that run as the scheduler's gateway share one owner and reach each other's sessions. A schedule naming a person runs as that person. A turn a webhook delivery started, and the runs it fires, still reach no session but their own (`UntrustedReachError`).

Breaking: `PrincipalKind` is no longer exported from `@flow-state-dev/engine/host`, and `Principal`, `SessionRecord`, `RequestRecord`, the runner's envelope and `runAction`'s options carry no `kind` / `principalKind`. Drop it where you set it. A stored record that still has `principalKind` is read as before; the field is ignored. A session store no longer keeps `principalKind` write-once; `incarnationToken` is the one write-once field.

Docs: the authentication reference (the owner as the only boundary, and untrusted input fenced at its own door), and the resources guide on reaching another session.

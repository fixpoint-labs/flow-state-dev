---
"@flow-state-dev/workforce": minor
---

`openInventory` writes through a session of its own per writer flow, org and user, so two apps can open their inventories on one store (FIX-3141).

- **The default writer session is `inventory-binder-<digest>`**, where the digest is 32 hex characters made from the writer flow's kind, the org and the user. It was `inventory-binder` for every caller, and a session belongs to one user, one org and one flow, so the second app to open on a shared store was refused with `Session inventory-binder belongs to another user`. A `workerWriter.sessionId` you pass is used as given.
- **Breaking: `INVENTORY_WORKER_WRITER_SESSION` is removed.** Nothing replaces it on the package root. To know the session id, pass your own `workerWriter.sessionId`.
- On a store an earlier version opened, the first boot creates the new session and writes the same rows. The old `inventory-binder` session stays in the store, unused.

Docs: the workforce reference's inventory section names the writer session.

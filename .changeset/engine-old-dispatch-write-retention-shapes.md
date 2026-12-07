---
"@flow-state-dev/engine": patch
"@flow-state-dev/core": patch
---

Stored dispatch stamps, write sessions and request records are read only in their current shape (FIX-3099).

- **A dispatch stamp in an earlier shape is refused.** One that stores its entry as `target`, or names its sender with no `lineageId`, can't be read. A queued or in-flight delivery carrying one is dropped and reconciled, never run (`unreadable_dispatch_stamp`), and a `{ from: true }` reply from it is refused as `no-sender`. A parent waiting on such a request is not resumed by its end and waits until its deadline.
- **A default write session that names no admitting instance is refused.** Its write fails as `not_writable` and its records have no governing flow; the next write from the resource route makes a session in the current shape.
- **Retention keeps a request record stored with no `finalizedAtMs`.** It is read like `null`, a run that never said it finished, and is never evicted: such a record from an earlier release is abandoned, not migrated.
- **`RequestSpendSeam` (`@flow-state-dev/core/internal`) requires `pending()` and `total()`.** A custom spend seam must implement both.

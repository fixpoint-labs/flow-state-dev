---
"@flow-state-dev/engine": patch
---

Stored dispatch stamps, write sessions and request records are read only in their current shape (FIX-3099).

- **A dispatch stamp in an earlier shape is no stamp.** One that stores its entry as `target`, or names its sender with no `lineageId`, reads as none, so the request is not a dispatched one: a `{ from: true }` reply from it is refused as `no-sender`.
- **A default write session that names no admitting instance is refused.** Its write fails as `not_writable` and its records have no governing flow; the next write from the resource route makes a session in the current shape.
- **Retention keeps a request record stored with no `finalizedAtMs`.** It is read like `null`, a run that never said it finished, and is never evicted.

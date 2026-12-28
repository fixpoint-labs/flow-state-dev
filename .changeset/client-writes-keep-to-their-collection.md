---
"@flow-state-dev/engine": patch
---

A browser can write and delete only the keys a collection's pattern matches (FIX-3400). With client writes allowed on `notes/*`, a `PATCH`, `DELETE` or `POST` naming `secret/a` reached a key of `notes/secret/*`, whatever that collection allowed. Those requests now answer `400`, as the reads already did. A `POST` also takes the full storage key as its topic, as the other routes do: `notes/a` on `notes/*` creates `notes/a`, and `files/a` on `files/**` creates `files/a` rather than `files/files/a`.

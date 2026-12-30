---
"@flow-state-dev/engine": patch
---

A browser can write and delete only the keys a collection's pattern matches (FIX-3400): with client writes allowed on `notes/*`, a `PATCH`, `DELETE` or `POST` naming `secret/a` now answers `400`, where it used to reach a key of `notes/secret/*`. A `POST` also takes the full storage key as its topic, as the other routes do: `files/a` on `files/**` creates `files/a`, not `files/files/a`.

---
"@flow-state-dev/engine": minor
---

Stored records from old builds are now refused on every route (FIX-3400). A session with no organization answers `409 migration-required` on the state, manifest, children and resource routes, also in an app where nothing authenticates. A request with no `source` can no longer be retried, continued or resumed on the in-memory and filesystem stores: those routes answer `404`, and the session's turns name its source `unknown`.

---
"@flow-state-dev/engine": patch
---

Two kinds of old stored record that some routes still let through are now refused (FIX-3400).

- **A session stored with no organization.** In an app where nothing authenticates, the state, manifest, children and resource routes still read it, and the resource routes still wrote to it. They now answer `409 migration-required`, as the other session routes do.
- **A request stored with no `source`.** The in-memory and filesystem stores read it as `http`, so it could be retried, continued or resumed. They now return it as stored, as the SQLite and Postgres stores do, and those routes answer `404`.

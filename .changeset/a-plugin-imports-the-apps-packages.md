---
"@flow-state-dev/app": patch
"@flow-state-dev/teammates": patch
---

A plugin's server code can import the `@flow-state-dev/*` packages its app depends on, not only those `@flow-state-dev/app` does (FIX-3417). An app names itself with `hostLibrariesFrom(import.meta.url)`, from `@flow-state-dev/app/host`, where its module loads. Teammates does, so a plugin can import `@flow-state-dev/workforce` and give its own teammate a worker flow.

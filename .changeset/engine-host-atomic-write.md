---
"@flow-state-dev/engine": patch
"@flow-state-dev/harness-manager": patch
---

`atomicWriteFile` is exported from `@flow-state-dev/engine/host`, for a store or host that keeps state in files (FIX-3152). It writes through a temporary file and a rename, so a crash leaves the old file whole; `{ mode: 0o600 }` makes a new file readable by its owner only, and `{ fsync: true }` syncs before the rename.

`assertPositiveInt` is no longer exported from `@flow-state-dev/harness-manager`; its last caller outside the package now validates its setting with a schema.

Docs: for `/release-docs` to write (this PR edits no README): packages/engine/README.md's `engine/host` section should list `atomicWriteFile` and its `mode` and `fsync` options.

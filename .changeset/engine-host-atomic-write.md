---
"@flow-state-dev/engine": patch
"@flow-state-dev/harness-manager": patch
---

`atomicWriteFile` is exported from `@flow-state-dev/engine/host`, for a store or host that keeps state in files (FIX-3152). It writes through a temporary file and a rename, so a crash leaves the old file whole; `{ mode: 0o600 }` makes a new file readable by its owner only, and `{ fsync: true }` syncs before the rename.

Docs: packages/harness-manager/README.md names `assertPositiveInt` among the guards a host runs at its own door: it refuses a timer setting (`runTimeoutMs`, `maxAttempts`, `workspace.provisionTimeoutMs`) that is not a whole number from 1 to `MAX_TIMER_MS`, before any task is claimed.

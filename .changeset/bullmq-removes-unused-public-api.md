---
"@flow-state-dev/bullmq": minor
---

Removes unused public API from `@flow-state-dev/bullmq` (FIX-3099).

- **`CreateJobProcessorOptions.retry` is removed.** `createJobProcessor` never read it: a job's attempts and backoff come from the options it was enqueued with. Set `retry` on `createBullmqRuntime` or `bullmqJobQueue`, as before; nothing replaces the processor option.
- **The connection, retry and lease internals are no longer exported from the root:** `resolveProducerConnection`, `resolveProcessorConnection`, `ResolvedConnection`, `toJobOptions`, `resolveDlqName`, `leaseJobId` and `DEFAULT_LEASE_MS`. Only the package's own tests read them. No replacement: pass a connection and `retry` to `createBullmqRuntime` or `bullmqJobQueue`, which apply them.

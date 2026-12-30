---
"@flow-state-dev/contracts": patch
"@flow-state-dev/engine": patch
"@flow-state-dev/client": minor
"@flow-state-dev/store-sqlite": patch
"@flow-state-dev/store-postgres": patch
---

The debug reads can list every user and org resource stored for the caller, across all flows, with no session (FIX-3447).

- `client.debug.listStored()` answers each resource and collection with the flows that declare it, how many records it holds and their size, and the records no running flow declares any more, by key and size. `client.debug.listStoredRecords(flow, ref, { limit, cursor, topic })` pages one's records by name and size, `client.debug.fetchStoredRecord(flow, ref, storageKey)` reads one record, and `client.debug.fetchStoredContent(flow, ref, storageKey)` reads its text.
- They answer only where the debug endpoints are on (`debugEndpointsEnabled`). `secret` fields and other users' rows are left out.
- The listings read no record's value on SQLite and Postgres: `ContentStore` and `ResourceStateStore` gain an optional `sizes(scopeType, scopeId, keyPrefix)`, the stored keys with their sizes. A store without it is measured by reading the values.

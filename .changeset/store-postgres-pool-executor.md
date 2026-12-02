---
"@flow-state-dev/store-postgres": patch
---

`@flow-state-dev/store-postgres/host` exports `poolExecutor(pool)`, which turns a `pg.Pool` into the `QueryExecutor` the stores take. Hosts that built this adapter by hand can call it instead.

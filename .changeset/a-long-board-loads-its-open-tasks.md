---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/store-sqlite": patch
"@flow-state-dev/store-postgres": patch
---

A durable task board reads what its open work costs, however many finished tasks it holds (FIX-3306).

- **A request reads the tasks in play.** On a resource-backed board, `list()` and `listTasks(filter)` answer the open tasks (queued, running, waiting), the finished ones still owed to their filer, and every task the request read since. A finished task is read by id: `getCommitted(id)` and `getTask` read it, and `load(ids)` reads several. `get(id)` stays synchronous and answers only what the request has read. A board in memory still holds every task.
- **History a page at a time.** `listTasks({ status: "done", limit, cursor })` returns `{ tasks, next }`: newest first, 50 by default, at most 200 (more is refused). The filter applies within a page, so a page can be short while `next` is set. `listPage(filter, { limit, cursor })` on the board's handle. The task tools' `listTasks` returns the tasks in play and the newest page, with `next`; pass it as `cursor` for the page after.
- **Task ledgers keep three indexes** (`phase`, `causedBy`, `runSession`) beside FIX-3302's `parent`, and are lazy at every scope. A resource-backed board over a collection that doesn't declare them is refused by name: declare it with `defineTaskCollection`.
- **`ResourceCollectionRef.findPage(index, value, { limit, after, order })`** reads a declared index a page at a time, returning `{ entries, next }` (core). The in-memory store keeps index entries as the SQL stores do, and every store's index lookup takes a page (engine, store-sqlite, store-postgres).

Docs: the task-board reference's read section says what a durable board's `list()` answers, how history is paged, and that a finished task is read by id. The resource collections reference gains `findPage`.

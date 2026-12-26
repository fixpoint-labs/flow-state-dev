---
"@flow-state-dev/orchestration": patch
"@flow-state-dev/harness-manager": patch
---

A task's status note now lasts only while a run is on it, and the coding board says when work a task filed is running (FIX-3422).

- **`statusNote` is cleared when a task stops running.** A row that ends, is parked, is requeued for a retry, or has its lapsed lease reclaimed keeps no `statusNote`, so a reader (`listTasks`, `getTask`, a board view) never shows a stopped run's last line as current. The note is unchanged while the row is `running`.
- **The coding board view's rows gain `filedWork`.** A row parked on work it filed (a `children` hold) carries `{ leaseUntil, statusNote }` for the run holding the latest lease among that work, at any depth, or `null` when none does (the work is only queued or held). Other rows carry `null`. It is optional, so a client reading an older server guards with `== null`. Tell whether it still runs by the board's rule, `leaseLapsed`, at your own `now`.

Docs: the coding board view's row reference gains `filedWork`; the task status note is described as a running row's.

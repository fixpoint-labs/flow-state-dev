---
"@flow-state-dev/orchestration": minor
"@flow-state-dev/ui": minor
"@flow-state-dev/teammates": minor
---

A task whose run stopped partway can be stopped or tried again (FIX-3340). A board's `retry` (and the `retryTask` action) now takes an open task no run works on, beside a failed or cancelled one; a queued, held or working task is still refused. `TaskActions` takes `stuck`, which draws **Try again**. In Teammates, a task's popup keeps **Stop** in view until the task ends, and a stuck one says so and offers **Try again**.

Docs: `apps/docs/docs/reference/ui-components.md` (`TaskActions`: `stuck`), and the reference for `retryTask`, which now also takes a stuck task.

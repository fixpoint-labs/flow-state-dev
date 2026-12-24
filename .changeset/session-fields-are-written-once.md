---
"@flow-state-dev/workforce": minor
---

A session field is written once, when the conversation opens, and hand-overs still carry it down (FIX-3351).

- **Removed:** `written` on a session field, `fields` on a message to a worker, `settingsOnSave` on a worker flow entry, and `followUp` and `fromFile` in a task-input hook. A choice that changes mid-conversation belongs on the worker's settings or on the task.
- **`retiredSettings` can say when a stored value still matters:** `{ name, drops }` ignores the stored values `drops` accepts, and the rest are refused by name.
- **`turnDelegates(installation, ctx)` answers who the running worker can hand work to now**, each with its roster entry, for an app's own prompt line about them.
- **Removed from an inventory entry:** `doorTakesFields`. An app that Shift Manager reads still writes its inventory when it opens: put `inventoryWriterActions()` on an internal flow, then call `openInventory({ workers: inventoryWorkers(installation) }, …)`.
- **The approval for a hire made in a conversation names the coding agent and the workers the hire can hand tasks to**, beside its flow and tools.

Docs: the Workforce kit reference (session fields, worker flow entries, inventory), the hiring page and `packages/workforce/README.md`.

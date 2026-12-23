---
"@flow-state-dev/workforce": minor
---

A worker says how apps offer it to you, with `userSession` in its `WORKER.md` or its settings at hire (FIX-3349): `ongoing` for one long-lived session, `as-needed` for a session per piece of work, or `none` for a worker whose work comes by task, routine or message. Left out, it is `as-needed`.

- **Every roster entry carries `userSession`.** An app that lists workers to talk to leaves out the ones that say `none`. A worker on a flow that answers only inside a task, such as a coder, always reads as `none`, and any other value on one is refused by name.
- **It is a default for the screen, and refuses nothing.** Any app or plugin can still open a session with any worker, or a second one, and a `none` worker still takes tasks and answers a message.

Docs: the workers concept page, the Workforce and `WORKER.md` references, and *Delegating work*.

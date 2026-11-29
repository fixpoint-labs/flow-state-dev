---
"@flow-state-dev/engine": minor
---

A view can read another session through `ctx.resources.at({ session })` (FIX-2942). It used to throw "A view reads its own resources".

- **Reads only.** A session, user or org view reads the named session's collections and single resources (`list`, `get`, `getOptional`, `count`, `findBy`; `readState`, `readContent`, `readContentRaw`). A write through the handle refuses with `read_only`, as every write in a view does.
- **Admitted as an action is.** The same owner admission runs: a session the caller may not reach answers as an id no one holds, with `SessionNotFoundError`. A user or org view, which has no session of its own, is admitted by its caller alone.
- **The view stays live.** Each read is recorded like the view's own resource reads, so the answer's `topics` and `hears` name the session it read, and a write there tells the view to read again. A refused session is never named.

Docs: apps/docs/docs/concepts/resources.md and apps/docs/docs/concepts/views.md (a view may read another session's resources through `ctx.resources.at({ session })`, reads only; it hears a change there)

---
"@flow-state-dev/engine": minor
"@flow-state-dev/core": minor
---

`ctx.resources.at({ session })` reaches another session's single resources as well as its collections (FIX-2942). Naming a single resource there used to throw.

- **An async handle.** A single resource's state is a property in the run's own session. In another session every verb waits on that session's admission first, so `ctx.resources.at({ session }).prefs` is a `NamedSessionResourceRef`: `patchState`, `setState`, `updateState`, `incState`, `pushState`, `getOrPatchState`, `readContent`, `readContentRaw` and `writeContent`, each returning a Promise, and `readState()` for the state. `get("prefs")` hands out the same handle. Naming the run's own session hands out the same async handle too, over its own resource, so code that names a session it was handed meets one shape.
- **Admitted as collections are.** A session the caller may not reach answers every verb as an id no one holds does, with `SessionNotFoundError`. A turn a webhook delivery started is refused with `UntrustedReachError`, and a machine's run reaches no other session.
- **Writes.** A write is heard on the named session's topic, never the writer's. A session-scoped single resource now takes `wakeEntry`, as a collection does: a write from another session owes a wake on that session's entry before it is written, and a burst of writes starts one turn there.
- **Types.** `at()`'s type exposes each single resource as `NamedSessionResourceRef<State>`. New exported types: `NamedSessionResourceRef`, `NamedSessionResources`, `NamedSessionRegistry`. `ctx.resources.acrossSessions()` still reads collections only.

Docs: apps/docs/docs/concepts/resources.md and apps/docs/docs/reference/resources.md (another session's resources: single resources are reachable through `ctx.resources.at({ session })` as an async handle, read with `readState()`; `defineResource` takes `wakeEntry`)

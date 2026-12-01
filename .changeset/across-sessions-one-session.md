---
"@flow-state-dev/engine": minor
"@flow-state-dev/core": minor
"@flow-state-dev/store-sqlite": patch
"@flow-state-dev/store-postgres": patch
---

A read across sessions can name one session (FIX-2946): `ctx.resources.acrossSessions().<name>.list({ where: { session } })`, alone or beside a `key` or `index` filter.

- The store answers it in the same query, narrowed to that session, still joined on the owner and admitted per session. A session the caller can't reach answers an empty page, exactly as one that holds nothing does.
- A cursor is bound to the session it was read for, and opens under no other filter.
- This is how a user-scope view reads one conversation's session-scoped rows: a view still can't use `ctx.resources.at`.
- `ResourceStateStore.listAcrossSessions` takes an optional `session` (the session's storage key). A custom store implements it as a narrowing of its owner query.

- `resolveUserStorageKey` stays on the root: a host reading a user's stored records by hand (an upgrade step of its own) names the user's cell with it.

Docs: apps/docs/docs/reference/resources.md (the `acrossSessions().list` filters gain `session`, and how it combines with `key` and `index`), packages/engine/README.md (`resolveUserStorageKey`, for a host reading a user's stored records).

---
"@flow-state-dev/core": minor
---

A flow copy is minted with `id`, `config` and `resources` only (FIX-3099).

- **Breaking: every other instance option is removed.** Calling a flow definition with `kind`, `authentication`, `actions`, `session`, `request`, `user`, `org`, `tools`, `voice`, `tokenCounter`, `costEstimator`, `isolateUserState`, `isolateOrgState` or `ownerPin` no longer type-checks, and a call that reaches past the types throws `Flow "<kind>" instance options set "<key>", which is not an instance option`, naming the key. Set these on `defineFlow(...)` instead; a copy that needs different behaviour reads it from its `config` bag. An owner pin is set by `register(flow, { pin })`.
- `FlowInstanceOptions` now takes two type parameters, `<TResources, TConfigSchema>`.

Docs: the flows reference's instance-options table lists `id`, `config` and `resources`, and says every other key throws.

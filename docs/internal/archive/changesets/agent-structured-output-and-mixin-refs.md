---
"@flow-state-dev/core": patch
"@flow-state-dev/workforce": patch
---

Close two FIX-702 Agent-primitive gaps so structured-output, preset-parameterized participants can be registry Agents:

- **`Agent.outputSchema`** — an Agent can now declare a structured output contract. `materializeAgent` honors it for the **standalone** shape (the generator emits the typed shape, subject to the same OpenAI-strict requirement as any generator output); **workers** still emit `z.string()`, since the skills pattern machinery builds follow-on actions from text.
- **Mixin references in `usesMixins`** — `usesMixins` now accepts a string key (resolved against the `mixinCatalog`, as before) **or** a mixin reference used as-is, including a `someMixin.presets({ ... })`-configured mixin. This keeps full preset typing, mirroring how `generator({ uses })` already consumes mixins.

Both changes are purely additive — existing string-key, string-output Agents materialize identically.

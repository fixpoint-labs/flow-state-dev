---
"@flow-state-dev/engine": minor
---

`encodeStreamEvent` is removed from `@flow-state-dev/engine/internal` (FIX-3099). Only the engine's own tests read it there; the subpath is not public API. The engine still encodes every SSE event itself; no replacement.

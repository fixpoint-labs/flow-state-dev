---
"@flow-state-dev/app": patch
"@flow-state-dev/teammates": patch
---

A plugin's card in a Teammates conversation can open things (FIX-3413). A fill of `item-renderers.renderers` gets `openPage`, `openSheet`, `openTeammate` and `openTask` beside its `item` (`TeammatesCardProps`). In `@flow-state-dev/app/react`, `RendererPropsProvider` hands renderer fills props of the app's own.

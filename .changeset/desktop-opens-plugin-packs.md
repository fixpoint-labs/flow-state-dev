---
"@flow-state-dev/app": minor
"@flow-state-dev/teammates": patch
---

A plugin pack opened or dropped on the Teammates desktop app goes to the Plugins screen's preview (FIX-3156).

- **`APP_DESKTOP_BRIDGE` and `DesktopBridge`** (`@flow-state-dev/app/react`): the page global a desktop app sets on the page it serves. It is the one receive-only bridge: `onPack(listener)` hears a pack opened or dropped on the app, as its file name and bytes, never a path. It is absent outside a desktop app.
- **Teammates' page** sends such a pack to the upload route. It previews it only to show early why it can't be applied, then opens `/?screen=settings&plugins=preview`, where the Plugins screen asks the person to approve it. The page never applies a plugin. A refusal (too large, not a pack, the start secret missing, another site, not the operator) is shown and not retried.

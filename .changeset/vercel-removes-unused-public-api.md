---
"@flow-state-dev/vercel": minor
---

Removes unused public API from `@flow-state-dev/vercel` (FIX-3099).

- **`VercelHandlerOptions.onAbort` is removed.** Only `createVercelHandler` honoured it; `createVercelBareHandler` ignored it. No replacement: to react to a client disconnect, listen on the request's own `req.signal` in your route.
- **The `FlowApiRouter` type is no longer re-exported.** Import it from `@flow-state-dev/engine/host`, where it is declared.

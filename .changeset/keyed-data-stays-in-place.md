---
"@flow-state-dev/engine": patch
---

A keyed `data` item now updates in place: a later `ctx.emit.data(..., { key })` snapshot keeps the first one's position in the feed instead of moving below items emitted after it (FIX-3322).

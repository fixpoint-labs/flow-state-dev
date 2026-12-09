---
"@flow-state-dev/workspace": patch
---

`freePort()` is exported: a loopback port nothing listens on now (FIX-3155). `freePort(preferred)` returns `preferred` when it is free, so a server that restarts keeps its address (FIX-3156).

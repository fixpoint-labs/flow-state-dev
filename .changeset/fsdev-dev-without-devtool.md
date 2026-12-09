---
"@flow-state-dev/fsdev": patch
---

`executeDevCommand` takes `devtool: false`, for a command that serves its app's pages through `fsdev dev` and shows its users no DevTool: no DevTool port, no DevTool address in the pages, and the anonymous debug surface and verbose tracing stay off on loopback too (FIX-3152).

---
"@flow-state-dev/workspace": patch
---

`readFolderSource(root, request)` is exported from the package root: it answers a glob, read or grep over a folder on the host, skipping hidden names, `node_modules` and links below the top, within `SOURCE_READ_LIMITS` (FIX-3321).

---
"@flow-state-dev/core": patch
---

Adding a link that's already there keeps one (FIX-3534). On a resource with `edges`, `edges.add` with the same `from`, `to` and `type` as an active edge returns that edge unchanged and stores nothing, even when two requests add it at once. To change its `confidence`, `validFrom` or `source`, supersede it and add it again. Docs: the resources guide (`edges`).

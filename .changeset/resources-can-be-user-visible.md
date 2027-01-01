---
"@flow-state-dev/core": minor
"@flow-state-dev/contracts": minor
"@flow-state-dev/engine": patch
"@flow-state-dev/client": patch
---

`defineResource`, `defineResourceCollection` and `defineProjectedResourceCollection` take `userVisible: true`, which says that users may be offered the resource in a list or a search (FIX-3580). Without it a resource is internal, such as memory or an index. It changes no permission. The debug list of stored resources reports it as `userVisible`. Docs: the resources reference.

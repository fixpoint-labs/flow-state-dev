---
"@flow-state-dev/contracts": minor
---

`SuspensionItem.allow` is required (FIX-3099). Code that builds a `suspension` item itself must now pass `allow`, e.g. `allow: ["approve", "reject"]`. The engine always sets it on the items it emits.

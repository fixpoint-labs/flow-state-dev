---
"@flow-state-dev/workforce": patch
"@flow-state-dev/workstation": patch
"@flow-state-dev/core": patch
---

A worker whose own model was turned off, or that no key reaches, now answers on its flow's default model instead of failing (FIX-3495). This happens when the app's resolver orders routes, which an `allow` list needs. The worker's saved setting stays as it is. In Workstation, the line under the reply names the model that was passed over and says where to change it: turn it on in Settings under *Enabled models*, or pick another model in *Edit teammate*.

A worker with the `hire` tool is told, on each turn, which models a hire can name now: the ones the app lists that a key or gateway reaches. A refused hire offers those, not the whole list. Workstation's Chief of Staff names a model on a hire only when the user asks for one.

`NOT_ALLOWED`, the reason a call for a model the app doesn't allow is passed over with, is exported from `@flow-state-dev/core/helpers`.

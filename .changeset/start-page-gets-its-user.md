---
"@flow-state-dev/app": patch
---

An app's `start` page gets the user its FlowState declares (FIX-3235).

`createAppCli`'s `start` now hands the page the `devtool` config the app's `createFlowState({ devtool })` declares, as `fsdev dev` does. Before, the page got none, named the DevTool's default user, and every per-user route answered 403 "Caller is not the owner of the requested resource". `teammates start` showed "Can't reach the lab" with that 403.

Docs: none.

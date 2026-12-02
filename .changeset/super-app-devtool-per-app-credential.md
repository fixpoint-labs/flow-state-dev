---
"@flow-state-dev/devtool": patch
---

`@flow-state-dev/devtool/react` exports `takeLinkedCredential(storageKey?)`, `keptCredential(storageKey?)` and `TAB_CREDENTIAL_KEY`. A page that fronts several apps can keep the operator credential a link hands over (`#fsd-token=…`) under one key per app, so one app's credential is never sent to another (FIX-3077). `readBearerToken()` is unchanged.

Docs: packages/devtool/README.md (the two readers and the key, next to `readBearerToken`).

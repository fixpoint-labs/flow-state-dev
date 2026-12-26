---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/contracts": patch
---

`createModelResolver` and `createFlowState`'s `models` take `routeOrder` (who is asked to serve a model: your own key, OpenRouter, Vercel) and `backupModels`, so a call whose account is out of budget moves to the next one, and the answer's `fellBackFrom` says what it moved on from (FIX-3430). A list of models now moves on only when a provider is spent, unavailable, unreachable, doesn't have the model or rejects the key; a bad request or a policy block stops at once instead of going to the next model.

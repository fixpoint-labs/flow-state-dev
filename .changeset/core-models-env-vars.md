---
"@flow-state-dev/core": patch
---

`@flow-state-dev/core/models` exports `PROVIDER_ENV_VARS` and `GATEWAY_ENV_VARS`: the environment variable each built-in provider and gateway reads its API key from, by provider or gateway name (FIX-3154).

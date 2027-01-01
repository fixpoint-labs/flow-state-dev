---
"@flow-state-dev/core": patch
---

An Anthropic model named with a dot, as the gateways list it (`anthropic/claude-sonnet-5.6`), now reaches Anthropic in its own spelling (`claude-sonnet-5-6`) when the app sets no `routeOrder` (FIX-3468). It worked only with an order set. The rewrite now changes the version alone, so a Bedrock id such as `us.anthropic.claude-…` on a provider registered as `anthropic` keeps its other dots. A pinned name (`anthropic:…`) is still sent as typed.

Docs: reference/models.md (Model strings: "The id reaches the provider or gateway exactly as written" no longer holds for the version in an Anthropic name), concepts/models.md (the paragraph on `model`)

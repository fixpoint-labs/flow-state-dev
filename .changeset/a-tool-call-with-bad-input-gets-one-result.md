---
"@flow-state-dev/core": patch
---

A generator turn no longer fails when the model calls a tool with input that doesn't match the tool's schema. The model gets one result, the validation error, and can call the tool again with corrected input. A `providerTools` entry the SDK runs itself also gets one result (FIX-3350).

Docs: none.

---
"@flow-state-dev/core": patch
---

A generator turn no longer fails when the model calls a tool with input that doesn't match the tool's schema. Before, the next model call carried two results for that one tool call, and Anthropic refused it with a 400 ("each tool_use must have a single result"), ending the turn. Now the model gets one result, the validation error, and can call the tool again with corrected input. A `providerTools` entry the SDK runs itself also sends one result now (FIX-3350).

Docs: none.

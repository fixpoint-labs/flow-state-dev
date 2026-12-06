---
"@flow-state-dev/contracts": minor
---

`BlockTraceItem.toolCall` is removed (FIX-3099). No `block_trace` item ever carried it: a tool call is always a `tool_output` item, whose `toolCall` (name, call id, arguments, generator block) is unchanged. Read a call from its `tool_output` item instead.

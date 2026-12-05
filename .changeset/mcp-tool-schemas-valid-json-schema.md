---
"@flow-state-dev/mcp": patch
---

MCP tool input schemas write exclusive bounds as numbers (FIX-3099).

- **`.gt()` and `.lt()` now come out as `exclusiveMinimum: n` / `exclusiveMaximum: n`.** `toolInputJsonSchema` and `tools/list` wrote them in the draft-04 form, `exclusiveMinimum: true` beside `minimum: n`, which is not a valid schema in draft-07, 2019-09 or 2020-12 (the dialect MCP reads when a schema names none). A client that compiles a tool's `inputSchema` refused such a tool. The schema is now core's draft-07 conversion, which is valid in all three.
- **An intersection (`a.and(b)`) no longer carries `unevaluatedProperties: false`.** Draft-07 has no such keyword; the action's own input schema still checks every call on the server.

---
"@flow-state-dev/core": patch
"@flow-state-dev/workforce": patch
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/orchestration": patch
---

A zod schema made by another copy of zod is accepted wherever a schema is checked (FIX-3157, part of FIX-3152). An npm install can give each package its own copy of zod: `@anthropic-ai/claude-agent-sdk` asks for zod 4 as a peer, npm puts it at the top of `node_modules`, and each `@flow-state-dev` package then gets a nested zod 3. A schema from one copy is not an instance of another copy's classes, so an app installing `@flow-state-dev/claude-code` beside `@flow-state-dev/workforce` refused its own session fields at start. Workforce's session fields, the harnesses kit's `worker.settings`, a resource's or collection's `edges`, and the goal-seek loop's `stateSchema` now recognise a schema by its shape.

- `@flow-state-dev/core/helpers` exports `isZodSchema(value)`, which says whether a value is a zod schema from any copy. `isZodObject` now narrows its argument to a zod object.

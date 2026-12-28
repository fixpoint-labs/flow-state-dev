---
"@flow-state-dev/core": patch
---

A generator turn on Claude Fable 5.1 or 5.2, Opus 5.5 or Sonnet 5.5 no longer fails with "Invalid `signature` in `thinking` block … bound to a different conversation" when its prompt, context or tools change between tool-loop steps (FIX-3437). These models bind each thinking block to the system prompt and tools it was written under, and a generator with function-form prompt, context or tools rebuilds them before every step, so a skill loaded mid-turn or state a tool wrote failed the next step.

Requests to these models, direct or through the Vercel AI Gateway, now set `thinking.blockBinding.prefixMismatchBehavior: "drop_block"` (with the `thinking-binding-controls-2026-08-01` beta), so Anthropic drops a stale thinking block and the model thinks again. An unset thinking mode is sent as `adaptive`, these models' default. A request that sets its own `blockBinding`, or a thinking type of `enabled`, `disabled` or `between_tools`, is left as written.

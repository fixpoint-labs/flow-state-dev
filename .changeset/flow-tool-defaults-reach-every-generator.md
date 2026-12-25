---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A flow's `tools: { defaults: { retry, timeoutMs } }` now applies to every tool call in the flow, and no longer changes the generator it applies to (FIX-1584).

- **Every generator.** The defaults reached only a generator that was itself an action's (or a webhook's, a schedule's or a task entry's) block. A generator inside a sequencer or a router, or called as another generator's tool, ran its tools with no retry and no timeout. If your flow sets these defaults, those tool calls now retry and time out as it says. A generator's own `flowTools.defaults` still win, key by key.
- **The generator stays as you wrote it.** A flow with `tools` set rebuilt each generator it held. The rebuilt one sent a mixin's `context` entries to the model twice, and dropped a `.connectOutput()` mapper, so the action returned the unmapped output.

Docs: the Flows reference's `tools` row lists the entry blocks the defaults reach; it is every generator that runs in the flow. The Generators (`flowTools`) and Webhooks (action policy) references say the defaults merge into a generator; the merge happens at the tool call.

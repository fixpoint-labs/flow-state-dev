---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A flow's `tools: { defaults: { retry, timeoutMs } }` now applies to every tool call in the flow, where it used to reach only a generator that was itself an action's or another entry's block (FIX-1584). If your flow sets these defaults, tool calls in a generator inside a sequencer, a router or another generator's tool now retry and time out too. Setting `tools` also no longer sends a mixin's `context` entries to the model twice or drops a generator's `.connectOutput()` mapper.

Docs: the Flows reference's `tools` row lists the entry blocks the defaults reach; it is every generator that runs in the flow. The Generators (`flowTools`) and Webhooks (action policy) references say the defaults merge into a generator; the merge happens at the tool call.

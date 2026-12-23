---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": patch
---

A generator's model call now gives up when the model sends nothing for 4 minutes, before its first output or between outputs (or before an unstreamed call returns), and fails the turn with a `timeout_error` that names the limit; a fallback list moves to the next model when the stalled one had sent nothing. Set `timeout: { firstChunkMs, chunkMs, stepMs }` on a generator to change a limit, or `timeout: false` for none; a limit past 5 minutes also needs a provider built with its own `fetch` (FIX-861).

Docs: generators reference (Options: the `timeout` option and its defaults); models concept page (When a model fails: a stall moves a fallback list on before output, and fails the turn after).

---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/core": minor
"@flow-state-dev/cursor": minor
---

`createClaudeCodeAgentMixin`, `createCodexAgentMixin`, `createCursorAgentMixin` and core's `harnessAgentMixin` declare no resources of their own: the flow registers the agent's collections because the agent is one of the generator's tools (FIX-3400). With the agent switched off (`.with({ tools: false })`, or a generator whose own `tools` leave the agent out), the flow registers none of them, since nothing would write them. `testBlock` on a generator holding one of these mixins doesn't register them either, as with any other tool; `testFlow` runs it through a flow, where they are registered.

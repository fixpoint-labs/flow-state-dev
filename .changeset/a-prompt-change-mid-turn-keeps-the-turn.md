---
"@flow-state-dev/core": patch
---

A generator turn on Claude Fable 5.1 or 5.2, Opus 5.5 or 5.6, or Sonnet 5.5 or 5.6 no longer fails when its prompt, context or tools change between tool-loop steps (FIX-3437). After such a change the model thinks again, which can use more output tokens.

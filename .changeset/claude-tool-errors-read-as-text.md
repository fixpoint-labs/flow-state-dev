---
"@flow-state-dev/claude-code": patch
---

A Claude Code tool or sub-agent that fails with content blocks keeps those blocks as its item's error message, instead of `[object Object]` (FIX-3400). That message is what the UI shows and what a later model turn reads.

---
"@flow-state-dev/core": patch
"@flow-state-dev/claude-code": patch
"@flow-state-dev/harness-manager": patch
---

A coding run that stops because Claude Code refused one of its calls with no one to ask now waits for a go-ahead instead of showing as done (FIX-3531). Claude Code's refusal text tells the model "the user doesn't want to take this action" and to stop, though a permission mode decided. The run's handle lists such calls in `declined`, with what refused each, and a harness manager holds the task on a question that names the call and the decider. Answering resumes the same session. Permission rules are unchanged.

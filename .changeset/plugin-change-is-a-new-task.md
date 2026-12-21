---
"@flow-state-dev/teammates": patch
---

Plugin Manager files a change to a plugin draft that has already built as a new Plugin Builder task, which reads the draft before it changes it. Before, each change was a follow-up in the same session, so every earlier build's conversation went into each step of the new one (FIX-3348). Follow-ups stay for a build that is still running, failed or asked something.

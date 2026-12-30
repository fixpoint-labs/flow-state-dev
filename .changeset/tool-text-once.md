---
"@flow-state-dev/core": patch
---

A tool's `mapModelOutput` runs once per call (FIX-3465). It ran a second time to build the model's next step, so a mapper whose answer changes, such as one that includes the time, told the model one thing in the turn that called the tool and another on every later turn. The model now reads the text recorded on the call's `tool_output` item. A model that runs its own tool loop still asks for the text again.

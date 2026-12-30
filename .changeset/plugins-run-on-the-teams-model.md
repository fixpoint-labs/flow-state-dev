---
"@flow-state-dev/core": patch
"@flow-state-dev/workstation": patch
---

A plugin's own model call can run on the model the team uses (FIX-3418). In Workstation, a flow's `model: "intent/chat"` is the model chosen in Settings, or by `WORKSTATION_MODEL`, and `"intent/utility"` is the small model for helper calls. Settings can now choose the model for helper calls and for `"intent/plan"`, `"intent/synthesize"`, `"intent/code"` and `"intent/reason"`; one left empty uses the team's model. Before, both failed with "No model is configured", and so did a teammate reading another teammate's conversation. A Google key now reaches Google's models directly. When no key reaches a model, the error names the key that is not set.

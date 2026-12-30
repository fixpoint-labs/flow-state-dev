---
"@flow-state-dev/workstation": patch
---

Turning a model off in Settings no longer stops work (FIX-3430). A type of work set to a model that is off runs on the team's model, where its calls failed. The team also keeps answering when you pick a new team model and turn the old one off before you restart.

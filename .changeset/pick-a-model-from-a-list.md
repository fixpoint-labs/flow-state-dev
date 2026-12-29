---
"@flow-state-dev/teammates": minor
---

Every model in Settings is picked from a list instead of typed (FIX-3430). *Enabled models* shows the models Teammates ships, each on until you turn it off, and *Add* takes one the list doesn't have. The team's model, the models by type of work, the backup models, and *Hire* and *Edit teammate* all offer that list, each model with the account its calls go to.

A folder saves only its changes, in `modelsOff` and `modelsAdded`. **The `models` setting and the `TEAMMATES_MODELS` variable are gone**, and Teammates won't start while one is set. Remove it, and add any model the shipped list doesn't have.

---
"@flow-state-dev/workstation": minor
---

Every model in Settings is picked from a list instead of typed (FIX-3430). *Enabled models* shows the models Workstation ships, each on until you turn it off, and *Add* takes one the list doesn't have. The team's model, the models by type of work, the backup models, and *Hire* and *Edit teammate* all offer that list, each model with the account its calls go to.

A folder saves only its changes, in `modelsOff` and `modelsAdded`. To write the list yourself, set `models`, or `WORKSTATION_MODELS`: it takes the shipped list's place, and turning models on and off in Settings still works on top of it. A folder with neither now offers every shipped model, where it offered the team's model alone.

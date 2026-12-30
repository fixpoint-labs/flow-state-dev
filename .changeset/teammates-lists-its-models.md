---
"@flow-state-dev/workstation": minor
---

Only the *Enabled models* in Settings run (FIX-3430). One that is off, or was never added, is refused by name wherever it is asked for: by a teammate, a plugin or as a backup. A type of work whose model is off runs on the team's model, which is always on. If you write the list yourself in `models` or `WORKSTATION_MODELS`, only those run, with what Settings turned on and off. Each model can also name the account to try first, saved in `routeFirst`; the rest of the order follows.

The list now holds 21 models. Names are written `maker/model`, with no account in front. A teammate saved with a model that isn't enabled can't answer until you turn that model on or pick another. A teammate saved with an `openrouter:…` or `vercel:…` model now runs on the team's model until you pick one in *Edit teammate*.

Docs: Workstation settings page (*Enabled models*: on and off, adding, try first, `models`); Workstation environment reference (`WORKSTATION_MODELS`).

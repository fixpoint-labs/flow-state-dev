---
"@flow-state-dev/teammates": minor
---

Teammates ships the list of models it runs, all on, so a new install has nothing to add (FIX-3430). *Models* in Settings turns one off, adds one that isn't listed, and chooses which account to try first for a model. A model that is off can't run anywhere: not as a teammate's, a helper's, a plugin's or a backup.

**If you saved the `models` setting or set `TEAMMATES_MODELS`, act once:** remove it. Teammates won't start with either. Put a model that isn't on the shipped list in `modelsAdded`.

**If your team's model isn't on the shipped list,** no teammate can answer until you add it: Settings says so, with a button that does it. A teammate saved with an `openrouter:…` or `vercel:…` model now runs on the team's model until you pick one in *Edit teammate*.

Docs: Teammates settings page (Models section: on and off, adding, try first; remove `models`); Teammates environment reference (remove `TEAMMATES_MODELS`).

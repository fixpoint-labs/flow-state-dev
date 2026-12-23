---
"@flow-state-dev/teammates": minor
---

*Hire a teammate* and *Edit teammate* have **Can hand coding to**, with a tick for each coder on your team (FIX-3295). Tick one for Researcher or a new hire and it can start coding tasks from its next turn; untick one for a teammate that has it and it can't any more, in open conversations too. Nothing changes until you change a tick, and *Reset* puts the ticks back as the team's files have them.

- **A `workerSettings` slot** on the `teammates` kit: a plugin adds its own part to both forms, and the form's one Save writes what it stages (`TeammatesWorkerSettingsProps`).
- **The ticks are the `coder` kit's**, on by default. An app without coding leaves it out with `openTeammates({ coder: coder().without(teammates.slots.workerSettings, "coder") })`.

Docs: the Teammates page (Can hand coding to) and the Teammates plugin page (the slot).

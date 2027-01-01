---
"@flow-state-dev/workforce": minor
"@flow-state-dev/orchestration": patch
"@flow-state-dev/workstation": minor
---

A worker can write the user's own skills and give them to workers on their roster (FIX-3492). The new `writeSkills` mixin (`writeSkillsMixin`, which the workforce kit adds) gives a worker two tools: `writeSkill` creates or replaces one of the user's skills (a name, a one-line description and its instructions), and `giveSkill` adds a skill, the user's own or one the files register, to a worker, the caller included. A standard worker gets the user's copy of it, as Edit teammate makes. Each runs only on a turn the user's own message started and waits for their approval. A name the files register, an invalid name or a key-shaped value is refused before asking. The user's skills are stored per user (`workforce/skills/*`); a worker that names one has it from its next turn with no restart, and an edit reaches a worker that already holds a copy on that worker's next turn. A worker picks the tools with `writeSkills: [tools]` under `mixins:`. `ResolvedWorker` carries `ownSkills`, and `WorkerInstallation` gains `ownSkills(ctx, names)` and `registersSkill(name)`. In Workstation, the lead teammate (`teammates.chief-of-staff`) has the tools.

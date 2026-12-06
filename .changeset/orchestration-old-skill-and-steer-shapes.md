---
"@flow-state-dev/orchestration": minor
---

Stored skills and steer lines are read only in their current shape (FIX-3099).

- **Retired skill modes are no longer read.** The skills collection schema accepts `contextMode: "inline"` only and no longer declares `patternBinding` or `outputSchema`; a stored manifest still carrying `fork` or `pattern` is read as stored and loads as an inline skill, like every other skill. The client snapshot no longer carries `pattern`, `workerCount` or `initialTaskCount`. `ensureSeeded` no longer re-seeds an already-seeded skill whose stored `contextMode` differs from its source: a name in `seededNames` is never written again (use `refreshSeededSkills` to rewrite one). `activeSkillsArraySchema` accepts only `mode: "inline"` and no longer rewrites `fork`/`pattern` entries to `inline`.
- **`steerLineOf` (`@flow-state-dev/orchestration/steer-line`, re-exported by `@flow-state-dev/workforce/browser`) reads the `steerLine` marker only.** An assistant line named `filer` or `board` with no marker is no longer read as a steer from its text; its parameter is now `{ type?, metadata? }`.

Docs: apps/docs/docs/reference/skill-md.md needs a release docs-fix (its "Stored skills" paragraph describes the `contextMode` re-seed).

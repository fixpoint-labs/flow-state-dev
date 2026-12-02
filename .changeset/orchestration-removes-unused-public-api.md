---
"@flow-state-dev/orchestration": minor
---

Removes unused public API (FIX-PENDING).

- **`resolveCatalogTools` is removed from the package root.** Nothing outside its own test called it. Look tool keys up in your catalog directly (FIX-PENDING).
- **The legacy skills capability is removed.** `createSkillsCapability`, `SkillsCapabilityOptions`, the `runSkill` router (`createRunSkillTool`, `RunSkillToolOptions`) and `inlineActivate` are gone. Use `createSkillsLibrary` and bind it per generator with `skills.with({ ... })`: `with({ allowed, dynamicActivation: true })` gives the model a `loadSkill` tool in place of `runSkill`. `createSkillActivator` still writes to `session.state.activeSkills` by default; bind the generator with `skills.with({ activeState: { scope: "session", field: "activeSkills" } })` to read it (FIX-PENDING).
- **`taskBoard({ toolCache })` takes a boolean only.** The object form and `TaskBoardToolCacheConfig` are removed. The cache is still on when a worker tool declares `cacheable`, and `toolCache: false` turns it off; set a tool's own TTL and scope with `cacheable: { ttl, scope }` (FIX-PENDING).

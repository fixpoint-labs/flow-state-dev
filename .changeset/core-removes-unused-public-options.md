---
"@flow-state-dev/core": minor
---

Removes public options and helpers that did nothing or had no caller (FIX-PENDING).

- **`request.onStepErrored` is removed from `defineFlow`.** Nothing ever ran it. To see a step or side-chain failure, read the failed `block_trace` on the trace channel, or use `onErrored` / `onFinished` for terminal failures (FIX-PENDING).
- **`requireTextOrObjectRoot` is removed from `makeSchemaStrict` and `assertStrictCompatible`.** Only tests set it. `assertStrictCompatible(schema, label)` now takes two arguments (FIX-PENDING).
- **`RunSkillInput` and `RunSkillOutput` are removed** from `@flow-state-dev/core/types`. They described orchestration's `runSkill` tool, which is removed; a skills-library binding's `loadSkill` tool replaces it (FIX-PENDING).

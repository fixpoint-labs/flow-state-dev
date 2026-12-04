---
"@flow-state-dev/core": minor
---

Removes public options and helpers that did nothing or had no caller (FIX-3099).

- **`request.onStepErrored` is removed from `defineFlow`.** Nothing ever ran it. To see a step or side-chain failure, read the failed `block_trace` on the trace channel, or use `onErrored` / `onFinished` for terminal failures (FIX-3099).
- **`requireTextOrObjectRoot` is removed from `makeSchemaStrict` and `assertStrictCompatible`.** Only tests set it. `assertStrictCompatible(schema, label)` now takes two arguments (FIX-3099).
- **`RunSkillInput` and `RunSkillOutput` are removed** from `@flow-state-dev/core/types`. They described orchestration's `runSkill` tool, which is removed; a skills-library binding's `loadSkill` tool replaces it (FIX-3099).
- **Only a task board installs a tool-result cache now.** A `cacheable` tool on a standalone generator is not cached. The second install path is removed: `createToolCacheCapability`, `bindToolCacheStore`, `CreateToolCacheCapabilityOptions` and `ToolCacheAccessor` are gone, as are `cacheable.keyFn` and `cacheable.cacheIf`. A task board still caches any worker tool that declares `cacheable: true` or `cacheable: { ttl, scope }`; the key is always the canonical arguments, and every successful result is stored (FIX-3099).
- **`sessionTitleGenerator`'s `messageLimit` is removed.** Nothing set it; the title is always written from the last 4 turns (FIX-3099).
- **`ContextOf` takes two type arguments.** Its unused third parameter, kept only for back-compat after resources moved to `ctx.resources`, is removed. Drop any third type argument you pass (FIX-3099).

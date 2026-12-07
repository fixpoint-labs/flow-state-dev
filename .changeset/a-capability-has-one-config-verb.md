---
"@flow-state-dev/core": minor
---

A capability is configured with one verb, `.with({...})` (FIX-3119).

- **Breaking: `.presets()` and `.config()` are removed from capabilities.** Use `.with({...})`, which takes preset keys and config fields in one bag. A preset key turns that preset on or off (`true`/`false`) or reshapes it (a function), as `.presets()` did; every other key is the config value, as `.config()` took it. A non-object config (a string, an array) is passed to `.with()` whole. The `presets:` and `config:` keys of `defineCapability` are unchanged.

  ```ts
  // Before
  uses: [memory.presets({ tools: false })]
  uses: [skills.config({ allowed: ["research"] }).presets({ dynamicActivation: true })]

  // After
  uses: [memory.with({ tools: false })]
  uses: [skills.with({ allowed: ["research"], dynamicActivation: true })]
  ```

- **A key that names neither a preset nor a config field throws** where `.with()` is called, naming the capability's presets and config fields. On a capability with no config, or with a closed object config schema, a misspelled preset name is caught there instead of being dropped.
- **A chained `.with(a).with(b)`** keeps the half `b` leaves out: a preset `b` names replaces `a`'s toggle for that preset and the presets `b` doesn't name keep `a`'s toggles, and config set in `b` replaces `a`'s config. On a ref that already carries config, `b` may hold preset keys alone, even when the config has required fields: `skills.with({ allowed: ["research"] }).with({ dynamicActivation: true })` typechecks. A capability that has not been configured still needs its required config fields in the bag. `ConfigCarried`, the type-only marker on every `.with()` result, is exported.
- **Error messages name `.with()`.** A capability whose config schema does not accept an absent value reads `requires configuration: call .with()`; a schemaless config reads `must be configured with .with()`; two uses of one capability with different config read `Conflicting config for capability "<name>"`.

Docs: apps/docs's capability pages (reference, concepts, write-a-capability, type helpers) and the catalog pages that configure a capability (skills, memory, workforce, utility blocks, SKILL.md reference) show `.with()` in place of `.presets()` and `.config()`.
